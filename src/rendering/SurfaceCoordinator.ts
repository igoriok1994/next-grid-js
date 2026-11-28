import type { ColumnLayoutSnapshot } from '../model/ColumnLayout';
import {
    resolvePinnedSurfaceGeometry,
    toLogicalCenterOffset,
    toNativeCenterOffset,
    type PinnedSurfaceGeometry,
} from '../model/PinnedSurfaceGeometry';
import type { ViewportSnapshot } from '../types';
import type { GridDom, PinnedRowsDom } from './DomBuilder';

export interface SurfaceViewportMetrics {
    readonly nativeWidth: number;
    readonly nativeHeight: number;
    readonly nativeGutter: number;
    readonly nativeScrollInset: number;
    readonly overlayGuard: number;
}

export type SurfaceCoordinatorDom = Pick<
    GridDom,
    | 'gridContainer'
    | 'headerViewport'
    | 'headerContent'
    | 'headerStartRow'
    | 'headerEndRow'
    | 'headerStartContent'
    | 'headerEndContent'
    | 'headerPinnedStart'
    | 'headerPinnedEnd'
    | 'bodyViewport'
    | 'bodyContent'
    | 'bodyCenterContent'
    | 'bodyRowContent'
    | 'bodyPinnedStart'
    | 'bodyPinnedEnd'
    | 'bodyPinnedStartContent'
    | 'bodyPinnedEndContent'
>;

/** Owns physical offsets and surface transforms, never binding or a frame scheduler. */
const NO_MOVE: Readonly<{ x: number; y: number }> = Object.freeze({ x: 0, y: 0 });

export class SurfaceCoordinator {
    private offsets: Readonly<{ scrollLeft: number; scrollTop: number }> = Object.freeze({
        scrollLeft: 0,
        scrollTop: 0,
    });
    private geometry: Readonly<PinnedSurfaceGeometry> = resolvePinnedSurfaceGeometry({
        nativeWidth: 0,
        nativeHeight: 0,
        nativeGutter: 0,
        overlayGuard: 0,
        startClipWidth: 0,
        endClipWidth: 0,
        centerContentWidth: 0,
        direction: 'ltr',
    });
    private height = 0;
    private canvasHeight = 0;
    private direction: 'ltr' | 'rtl' = 'ltr';
    private pinOrigins: readonly [number, number] = [0, 0];
    private headerTransform: string | null = null;
    private centerClip: string | null = null;
    private pinBodyTransforms: [string | null, string | null] = [null, null];
    private pinHeaderTransforms: [string | null, string | null] = [null, null];
    private headerOffsetWrites = 0;
    declare private pinnedRows?: readonly PinnedRowsDom[];
    declare private pinnedRowsLayout?: object;
    declare private pinnedRowsGeometry?: Readonly<PinnedSurfaceGeometry>;

    constructor(private dom: SurfaceCoordinatorDom | null) {}

    getGeometry(): Readonly<PinnedSurfaceGeometry> {
        return this.geometry;
    }

    setPinnedRows(surfaces: readonly PinnedRowsDom[] | undefined): void {
        this.pinnedRows = surfaces;
        this.pinnedRowsLayout = undefined;
        this.pinnedRowsGeometry = undefined;
    }

    commitPinnedRows<T extends object>(layout: Readonly<ColumnLayoutSnapshot<T>>): void {
        if (!this.pinnedRows) return;
        if (this.pinnedRowsLayout === layout && this.pinnedRowsGeometry === this.geometry) return;
        for (const dom of this.pinnedRows) {
            dom.centerClip.style.left = `${this.geometry.physicalLeftWidth}px`;
            dom.centerClip.style.width = `${this.geometry.centerWidth}px`;
            dom.centerContent.style.width = `${this.geometry.centerCanvasWidth}px`;
            dom.centerContent.dir = this.direction;
            for (const [clip, content, partition, side, origin] of [
                [
                    dom.startClip,
                    dom.startContent,
                    layout.start,
                    this.direction === 'rtl' ? 'right' : 'left',
                    this.pinOrigins[0],
                ],
                [
                    dom.endClip,
                    dom.endContent,
                    layout.end,
                    this.direction === 'rtl' ? 'left' : 'right',
                    this.pinOrigins[1],
                ],
            ] as const) {
                clip.dataset.physicalSide = side;
                clip.style.left = `${side === 'left' ? 0 : this.geometry.physicalLeftWidth + this.geometry.centerWidth}px`;
                clip.style.width = `${partition.clipWidth}px`;
                clip.style.display = partition.clipWidth > 0 ? 'block' : 'none';
                content.style.width = `${partition.totalWidth}px`;
                content.style.transform = `translateX(${origin}px)`;
                content.dir = this.direction;
            }
        }
        this.pinnedRowsLayout = layout;
        this.pinnedRowsGeometry = this.geometry;
        this.synchronizeOffsets();
    }

    getNativeOffsets(): Readonly<{ scrollLeft: number; scrollTop: number }> {
        return this.offsets;
    }

    getHeaderOffsetWriteCount(): number {
        return this.headerOffsetWrites;
    }

    getViewportSnapshot(): ViewportSnapshot {
        return {
            scrollLeft: toLogicalCenterOffset(
                this.offsets.scrollLeft,
                this.geometry.maxScrollX,
                this.direction,
            ),
            scrollTop: this.offsets.scrollTop,
            width: this.geometry.centerWidth,
            height: this.height,
        };
    }

    captureOffsets(force = false): void {
        const viewport = this.assertActive().bodyViewport;
        this.updateOffsets(viewport.scrollLeft, viewport.scrollTop, force);
    }

    /**
     * Moves the native viewport by a forwarded input delta and returns the applied delta.
     * Pinned wheel, touch and kinetic input start from the live native offsets because the
     * viewport's own `scroll` event may still be pending; the browser clamps each axis.
     */
    moveNativeOffsets(
        dx: number,
        dy: number,
        onPendingScroll: () => void,
    ): Readonly<{ x: number; y: number }> {
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) return NO_MOVE;
        const viewport = this.assertActive().bodyViewport;
        const left = viewport.scrollLeft;
        const top = viewport.scrollTop;
        const pendingScroll = left !== this.offsets.scrollLeft || top !== this.offsets.scrollTop;
        if (dx !== 0) viewport.scrollLeft = left + dx;
        if (dy !== 0) viewport.scrollTop = top + dy;
        const nextLeft = viewport.scrollLeft;
        const nextTop = viewport.scrollTop;
        if (nextLeft === left && nextTop === top) return NO_MOVE;
        this.updateOffsets(nextLeft, nextTop);
        if (pendingScroll) onPendingScroll();
        return Object.freeze({ x: nextLeft - left, y: nextTop - top });
    }

    private updateOffsets(scrollLeft: number, scrollTop: number, force = false): void {
        if (
            !force &&
            scrollLeft === this.offsets.scrollLeft &&
            scrollTop === this.offsets.scrollTop
        )
            return;
        this.offsets = Object.freeze({
            scrollLeft,
            scrollTop,
        });
        this.synchronizeOffsets();
    }

    writeOffsets(logicalLeft: number, top: number): void {
        const dom = this.assertActive();
        if (!Number.isFinite(top) || top < 0)
            throw new Error('Surface scrollTop must be nonnegative and finite');
        const left = toNativeCenterOffset(logicalLeft, this.geometry.maxScrollX, this.direction);
        dom.bodyViewport.scrollTop = top;
        dom.bodyViewport.scrollLeft = left;
        this.captureOffsets();
    }

    commitLayout<T extends object>(
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        metrics: Readonly<SurfaceViewportMetrics>,
        canvasHeight: number,
        resetHorizontal = false,
    ): void {
        const dom = this.assertActive();
        if (!Number.isFinite(canvasHeight) || canvasHeight < 0)
            throw new Error('Surface canvas height must be nonnegative and finite');
        const geometry = resolvePinnedSurfaceGeometry({
            ...metrics,
            startClipWidth: layout.start.clipWidth,
            endClipWidth: layout.end.clipWidth,
            centerContentWidth: layout.center.totalWidth,
            direction: layout.context.direction,
        });
        const logicalLeft = resetHorizontal ? 0 : this.getViewportSnapshot().scrollLeft;
        this.geometry = geometry;
        this.direction = layout.context.direction;
        this.height = metrics.nativeHeight;
        this.canvasHeight = canvasHeight;
        const origin = (clipWidth: number, totalWidth: number, clipOffset: number): number =>
            this.direction === 'rtl' ? clipWidth - totalWidth + clipOffset : -clipOffset;
        this.pinOrigins = [
            origin(layout.start.clipWidth, layout.start.totalWidth, layout.start.clipOffset),
            origin(layout.end.clipWidth, layout.end.totalWidth, layout.end.clipOffset),
        ];
        dom.gridContainer.classList.add('grid-separated-surfaces');
        dom.bodyViewport.style.direction = 'ltr';
        // Physical wrappers must not add RTL inline alignment to coordinated offsets.
        dom.headerViewport.style.direction = 'ltr';
        for (const [body, header, content, headerRow, partition, physicalSide] of [
            [
                dom.bodyPinnedStart,
                dom.headerPinnedStart,
                dom.bodyPinnedStartContent,
                dom.headerStartRow,
                layout.start,
                this.direction === 'rtl' ? 'right' : 'left',
            ],
            [
                dom.bodyPinnedEnd,
                dom.headerPinnedEnd,
                dom.bodyPinnedEndContent,
                dom.headerEndRow,
                layout.end,
                this.direction === 'rtl' ? 'left' : 'right',
            ],
        ] as const) {
            const left =
                physicalSide === 'left' ? 0 : geometry.physicalLeftWidth + geometry.centerWidth;
            body.dataset.physicalSide = header.dataset.physicalSide = physicalSide;
            body.style.direction = header.style.direction = 'ltr';
            body.style.left = header.style.left = `${left}px`;
            body.style.width = header.style.width = `${partition.clipWidth}px`;
            body.style.height = `${metrics.nativeHeight}px`;
            body.style.display = header.style.display = partition.clipWidth > 0 ? 'block' : 'none';
            content.style.width = headerRow.style.width = `${partition.totalWidth}px`;
            content.dir = headerRow.dir = this.direction;
        }
        dom.headerStartContent.style.width = `${layout.start.totalWidth}px`;
        dom.headerEndContent.style.width = `${layout.end.totalWidth}px`;
        dom.headerStartContent.dir = dom.headerEndContent.dir = this.direction;
        dom.headerViewport.style.left = `${geometry.physicalLeftWidth}px`;
        dom.headerViewport.style.width = `${geometry.centerWidth}px`;
        dom.headerContent.style.width = `${geometry.centerCanvasWidth}px`;
        dom.headerContent.dir = dom.bodyCenterContent.dir = this.direction;
        dom.bodyCenterContent.style.left = `${geometry.physicalLeftWidth}px`;
        dom.bodyCenterContent.style.width = `${geometry.centerCanvasWidth}px`;
        dom.bodyContent.style.width = `${geometry.nativeCanvasWidth}px`;
        dom.bodyContent.style.height = dom.bodyCenterContent.style.height = `${canvasHeight}px`;
        this.commitPinnedRows(layout);
        // Refresh native clamping after extent/gutter changes through the shared capture path.
        this.captureOffsets(true);
        this.writeOffsets(logicalLeft, this.offsets.scrollTop);
    }

    destroy(): void {
        this.dom = null;
        this.pinnedRows = undefined;
        this.pinnedRowsLayout = undefined;
        this.pinnedRowsGeometry = undefined;
    }

    synchronizeOffsets(): void {
        const dom = this.assertActive();
        const { scrollLeft, scrollTop } = this.offsets;
        if (dom.bodyRowContent) {
            const transform = `translateX(${scrollLeft}px)`;
            if (dom.bodyRowContent.style.transform !== transform)
                dom.bodyRowContent.style.transform = transform;
            const width = `${this.geometry.usableWidth}px`;
            if (dom.bodyRowContent.style.width !== width) dom.bodyRowContent.style.width = width;
            dom.bodyRowContent.dir = this.direction;
        }
        const headerTransform = `translateX(${-scrollLeft}px)`;
        if (this.pinnedRows)
            for (const region of this.pinnedRows)
                if (region.centerContent.style.transform !== headerTransform)
                    region.centerContent.style.transform = headerTransform;
        if (headerTransform !== this.headerTransform) {
            dom.headerContent.style.transform = headerTransform;
            this.headerTransform = headerTransform;
            this.headerOffsetWrites++;
        }
        const leftClip = Math.max(0, Math.min(this.geometry.centerCanvasWidth, scrollLeft));
        const rightClip = Math.max(
            0,
            this.geometry.centerCanvasWidth - scrollLeft - this.geometry.centerWidth,
        );
        // Chromium drops clip-path descendants near the end of a 16M-pixel canvas.
        // The positioned rectangular clip preserves native paint/hit testing without a second viewport.
        const clip = `rect(0px, ${this.geometry.centerCanvasWidth - rightClip}px, ${this.canvasHeight}px, ${leftClip}px)`;
        if (clip !== this.centerClip) {
            dom.bodyCenterContent.style.clip = clip;
            this.centerClip = clip;
        }
        for (const [body, header, origin, index] of [
            [dom.bodyPinnedStartContent, dom.headerStartContent, this.pinOrigins[0], 0],
            [dom.bodyPinnedEndContent, dom.headerEndContent, this.pinOrigins[1], 1],
        ] as const) {
            const bodyTransform = `translate(${origin}px,${-scrollTop}px)`;
            const pinHeaderTransform = `translateX(${origin}px)`;
            if (bodyTransform !== this.pinBodyTransforms[index]) {
                body.style.transform = bodyTransform;
                this.pinBodyTransforms[index] = bodyTransform;
            }
            if (pinHeaderTransform !== this.pinHeaderTransforms[index]) {
                header.style.transform = pinHeaderTransform;
                this.pinHeaderTransforms[index] = pinHeaderTransform;
            }
        }
    }

    private assertActive(): SurfaceCoordinatorDom {
        if (!this.dom) throw new Error('Cannot use a destroyed surface coordinator');
        return this.dom;
    }
}
