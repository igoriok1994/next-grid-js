import type { ColumnLayoutContext } from '../model/ColumnLayout';

export interface ConstructionViewportMetrics extends ColumnLayoutContext {
    readonly hostWidth: number;
    readonly hostHeight: number;
    readonly nativeWidth: number;
    // Calibration probe height, not the final body height after headers/footer.
    readonly nativeHeight: number;
    readonly nativeGutter: number;
    readonly nativeScrollInset: number;
    readonly horizontalGutter: number;
    readonly overlayGuard: number;
}

/** Calibrate native gutters before permanent grid DOM or listeners are created. */
export function captureConstructionViewportMetrics(
    container: HTMLElement,
    direction: 'ltr' | 'rtl' = 'ltr',
    scrollbarWidth: CSSStyleDeclaration['scrollbarWidth'] = '',
    hostSize?: Readonly<{ width: number; height: number }>,
): Readonly<ConstructionViewportMetrics> {
    const hostWidth = hostSize?.width ?? container.clientWidth;
    const hostHeight = hostSize?.height ?? container.clientHeight;
    const empty = {
        hostWidth,
        hostHeight,
        availableWidth: 0,
        minCenterWidth: 80,
        isMeasurable: false,
        direction,
        nativeWidth: 0,
        nativeHeight: 0,
        nativeGutter: 0,
        nativeScrollInset: 0,
        horizontalGutter: 0,
        overlayGuard: 0,
    };
    if (!container.isConnected || hostWidth === 0 || hostHeight === 0) {
        return Object.freeze(empty);
    }

    const doc = container.ownerDocument;
    const root = doc.createElement('div');
    root.className = 'grid-container';
    root.dataset.gridGeometryProbe = 'root';
    root.setAttribute('aria-hidden', 'true');
    Object.assign(root.style, {
        position: 'absolute',
        top: '0',
        left: '0',
        contain: 'strict',
        visibility: 'hidden',
        pointerEvents: 'none',
        width: `${hostWidth}px`,
        height: `${Math.max(100, hostHeight)}px`,
    });
    const viewport = doc.createElement('div');
    viewport.className = 'grid-body-viewport';
    viewport.dataset.gridGeometryProbe = 'viewport';
    Object.assign(viewport.style, {
        position: 'absolute',
        inset: '0',
        direction: 'ltr',
        overflowY: 'scroll',
        overflowX: 'scroll',
        scrollbarGutter: 'stable',
        border: '0',
        padding: '0',
    });
    if (scrollbarWidth) viewport.style.scrollbarWidth = scrollbarWidth;
    root.appendChild(viewport);
    try {
        container.appendChild(root);
        const nativeWidth = viewport.clientWidth;
        const nativeHeight = viewport.clientHeight;
        const nativeGutter = Math.max(0, viewport.offsetWidth - nativeWidth);
        const horizontalGutter = Math.max(0, viewport.offsetHeight - nativeHeight);
        // A reserved gutter can shrink clientWidth without shrinking the native scrollport.
        const canvas = doc.createElement('div');
        canvas.style.width = `${nativeWidth + 128}px`;
        canvas.style.height = '1px';
        viewport.appendChild(canvas);
        viewport.scrollLeft = 128;
        const nativeScrollInset = Math.max(0, Math.min(nativeGutter, 128 - viewport.scrollLeft));
        const configuredGuard = Number.parseFloat(
            doc.defaultView
                ?.getComputedStyle(root)
                .getPropertyValue('--next-grid-overlay-scrollbar-guard') ?? '',
        );
        const overlayGuard =
            nativeGutter > 0
                ? 0
                : Math.min(
                      nativeWidth,
                      Number.isFinite(configuredGuard) && configuredGuard >= 0
                          ? configuredGuard
                          : 16,
                  );
        return Object.freeze({
            hostWidth,
            hostHeight,
            availableWidth: Math.max(0, nativeWidth - overlayGuard),
            minCenterWidth: 80,
            isMeasurable: nativeWidth > 0,
            direction,
            nativeWidth,
            nativeHeight,
            nativeGutter,
            nativeScrollInset,
            horizontalGutter,
            overlayGuard,
        });
    } finally {
        root.remove();
    }
}
