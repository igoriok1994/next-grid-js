/** Shared physical/native geometry; logical pin identities stay in ColumnModel. */
export interface PinnedSurfaceGeometryInput {
    readonly nativeWidth: number;
    readonly nativeHeight: number;
    readonly nativeGutter: number;
    readonly nativeScrollInset?: number;
    readonly overlayGuard: number;
    readonly startClipWidth: number;
    readonly endClipWidth: number;
    readonly centerContentWidth: number;
    readonly direction: 'ltr' | 'rtl';
}

export interface PinnedSurfaceGeometry {
    readonly usableWidth: number;
    readonly protectedRightLane: number;
    readonly physicalLeftWidth: number;
    readonly physicalRightWidth: number;
    readonly centerWidth: number;
    readonly centerCanvasWidth: number;
    readonly nativeCanvasWidth: number;
    readonly maxScrollX: number;
}

export function resolvePinnedSurfaceGeometry(
    input: Readonly<PinnedSurfaceGeometryInput>,
): Readonly<PinnedSurfaceGeometry> {
    assertDirection(input.direction);
    for (const key of [
        'nativeWidth',
        'nativeHeight',
        'nativeGutter',
        'overlayGuard',
        'startClipWidth',
        'endClipWidth',
        'centerContentWidth',
    ] as const) {
        const value = input[key];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
            throw new Error(`Pinned surface geometry requires nonnegative finite ${key}`);
    }
    const scrollInset = input.nativeScrollInset ?? 0;
    if (!Number.isFinite(scrollInset) || scrollInset < 0 || scrollInset > input.nativeGutter)
        throw new Error('Pinned surface nativeScrollInset must be within the native gutter');
    const guard = input.nativeGutter > 0 ? 0 : Math.min(input.overlayGuard, input.nativeWidth);
    const usableWidth = input.nativeWidth - guard;
    const pinnedWidth = input.startClipWidth + input.endClipWidth;
    if (!Number.isFinite(pinnedWidth) || pinnedWidth > usableWidth + 1e-6)
        throw new Error('Pinned surface clips exceed usable geometry');
    const centerWidth = Math.max(0, usableWidth - pinnedWidth);
    const centerCanvasWidth = centerWidth > 0 ? Math.max(centerWidth, input.centerContentWidth) : 0;
    const logicalTravel = Math.max(0, centerCanvasWidth - centerWidth);
    const nativeCanvasWidth =
        logicalTravel > 0 ? input.nativeWidth + logicalTravel + scrollInset : input.nativeWidth;
    if (!Number.isFinite(nativeCanvasWidth))
        throw new Error('Pinned surface geometry exceeds finite precision');
    return Object.freeze({
        usableWidth,
        protectedRightLane: input.nativeGutter + guard,
        physicalLeftWidth: input.direction === 'rtl' ? input.endClipWidth : input.startClipWidth,
        physicalRightWidth: input.direction === 'rtl' ? input.startClipWidth : input.endClipWidth,
        centerWidth,
        centerCanvasWidth,
        nativeCanvasWidth,
        maxScrollX: Math.max(0, nativeCanvasWidth - input.nativeWidth - scrollInset),
    });
}

export function toLogicalCenterOffset(
    physicalX: number,
    maxScrollX: number,
    direction: 'ltr' | 'rtl',
): number {
    assertDirection(direction);
    if (!Number.isFinite(physicalX) || !Number.isFinite(maxScrollX) || maxScrollX < 0)
        throw new Error('Pinned surface offset requires finite coordinates and nonnegative range');
    const clamped = Math.max(0, Math.min(maxScrollX, physicalX));
    return direction === 'rtl' ? maxScrollX - clamped : clamped;
}

export function toNativeCenterOffset(
    logicalX: number,
    maxScrollX: number,
    direction: 'ltr' | 'rtl',
): number {
    return toLogicalCenterOffset(logicalX, maxScrollX, direction);
}

function assertDirection(direction: 'ltr' | 'rtl'): void {
    if (direction !== 'ltr' && direction !== 'rtl')
        throw new Error('Pinned surface direction must be ltr or rtl');
}
