import { PinnedKineticScroll, type KineticPosition } from './PinnedKineticScroll';

export interface PinnedInputControllerOptions {
    readonly surfaces: readonly HTMLElement[];
    readonly document: Document;
    readonly interactionRoot?: HTMLElement;
    /** The body row height in use, the step of a wheel line. */
    readonly getRowHeight: () => number;
    readonly getPosition: () => KineticPosition;
    /** Moves the sole native owner from its live offsets and returns the applied delta. */
    readonly moveNative: (dx: number, dy: number) => KineticPosition;
    readonly getBounds: () => Readonly<{ width: number; height: number }>;
    readonly requestFrame: () => void;
}

/** Forwards pinned input to the sole owner; continuation uses the Grid scheduler. */
export class PinnedInputController {
    private readonly kinetic = new PinnedKineticScroll();
    private touch: { id: number; x: number; y: number } | null = null;
    private destroyed = false;
    private enabled = false;
    private surfaces: readonly HTMLElement[];
    private readonly options: PinnedInputControllerOptions;
    constructor(options: PinnedInputControllerOptions) {
        this.options = options;
        this.surfaces = options.surfaces;
    }
    setSurfaces(surfaces: readonly HTMLElement[]): void {
        if (
            surfaces.length === this.surfaces.length &&
            surfaces.every((node, index) => node === this.surfaces[index])
        )
            return;
        const enabled = this.enabled;
        this.setEnabled(false);
        this.surfaces = Object.freeze([...surfaces]);
        this.setEnabled(enabled);
    }
    setEnabled(enabled: boolean): void {
        if (this.destroyed || enabled === this.enabled) return;
        this.cancel();
        this.enabled = enabled;
        const options = this.options;
        if (!enabled) {
            options.document.removeEventListener('touchstart', this.cancel, true);
            options.document.removeEventListener('touchcancel', this.cancel, true);
            options.document.removeEventListener('wheel', this.cancel, true);
            for (const node of this.surfaces) {
                node.removeEventListener('wheel', this.onWheel);
                node.removeEventListener('touchstart', this.onStart);
                node.removeEventListener('touchmove', this.onMove);
                node.removeEventListener('touchend', this.onEnd);
            }
            return;
        }
        options.document.addEventListener('touchstart', this.cancel, {
            passive: true,
            capture: true,
        });
        options.document.addEventListener('touchcancel', this.cancel, {
            passive: true,
            capture: true,
        });
        options.document.addEventListener('wheel', this.cancel, { passive: true, capture: true });
        for (const node of this.surfaces) {
            node.addEventListener('wheel', this.onWheel, { passive: false });
            node.addEventListener('touchstart', this.onStart, { passive: true });
            node.addEventListener('touchmove', this.onMove, { passive: false });
            node.addEventListener('touchend', this.onEnd, { passive: true });
        }
    }
    readonly cancel = (): void => {
        this.touch = null;
        this.kinetic.cancel();
    };
    isActive(): boolean {
        return this.kinetic.isActive();
    }
    advance(time: number): void {
        this.kinetic.advance(time, (x, y) => this.move(x, y));
    }
    destroy(): void {
        if (this.destroyed) return;
        this.setEnabled(false);
        this.destroyed = true;
        this.cancel();
        this.surfaces = [];
    }
    private move(dx: number, dy: number): KineticPosition {
        if (this.destroyed || !Number.isFinite(dx) || !Number.isFinite(dy)) return { x: 0, y: 0 };
        return this.options.moveNative(dx, dy);
    }
    private ownsEvent(event: Event): boolean {
        const root = this.options.interactionRoot;
        const ElementClass = this.options.document.defaultView?.Element;
        const target = event.target;
        if (!root || !ElementClass || !(target instanceof ElementClass)) return true;
        return (
            target.closest('.grid-interaction-root') === root &&
            !target.closest('input, textarea, select, [contenteditable="true"]')
        );
    }
    private readonly onWheel = (event: WheelEvent): void => {
        this.cancel();
        if (event.defaultPrevented || !this.ownsEvent(event)) return;
        if (event.ctrlKey || event.metaKey) return;
        const bounds = this.options.getBounds();
        const factor =
            event.deltaMode === 1
                ? this.options.getRowHeight()
                : event.deltaMode === 2
                  ? bounds.height
                  : 1;
        const xFactor = event.deltaMode === 2 ? bounds.width : factor;
        const moved = this.move(event.deltaX * xFactor, event.deltaY * factor);
        if (moved.x !== 0 || moved.y !== 0) {
            event.preventDefault();
            this.options.requestFrame();
        }
    };
    private readonly onStart = (event: TouchEvent): void => {
        this.cancel();
        if (!this.ownsEvent(event)) return;
        if (event.touches.length !== 1) return;
        const point = event.touches[0];
        this.touch = { id: point.identifier, x: point.clientX, y: point.clientY };
        this.kinetic.begin(performance.now(), this.options.getPosition());
    };
    private readonly onMove = (event: TouchEvent): void => {
        if (!this.ownsEvent(event)) return;
        if (event.touches.length !== 1) {
            this.cancel();
            return;
        }
        const point = event.touches[0];
        if (!this.touch) return;
        if (this.touch.id !== point.identifier) {
            this.cancel();
            return;
        }
        const moved = this.move(this.touch.x - point.clientX, this.touch.y - point.clientY);
        const consumed = moved.x !== 0 || moved.y !== 0;
        this.touch = { id: point.identifier, x: point.clientX, y: point.clientY };
        this.kinetic.sample(performance.now(), this.options.getPosition());
        if (consumed) {
            event.preventDefault();
            this.options.requestFrame();
        }
    };
    private readonly onEnd = (event: TouchEvent): void => {
        if (
            !this.touch ||
            event.touches.length !== 0 ||
            (event.changedTouches.length > 0 &&
                !Array.from(event.changedTouches).some(
                    (point) => point.identifier === this.touch!.id,
                ))
        ) {
            this.cancel();
            return;
        }
        this.touch = null;
        if (this.kinetic.release(performance.now())) this.options.requestFrame();
    };
}
