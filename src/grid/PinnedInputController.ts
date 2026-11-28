import { PinnedKineticScroll, type KineticPosition } from './PinnedKineticScroll';

export interface PinnedInputControllerOptions {
    readonly surfaces: readonly HTMLElement[];
    readonly document: Document;
    readonly interactionRoot?: HTMLElement;
    readonly rowHeight: number;
    readonly getPosition: () => KineticPosition;
    readonly moveNative: (dx: number, dy: number) => boolean;
    readonly getBounds: () => Readonly<{
        maxX: number;
        maxY: number;
        width: number;
        height: number;
    }>;
    readonly writePosition: (x: number, y: number) => void;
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
        this.kinetic.advance(time, (x, y) => {
            const before = this.options.getPosition();
            this.move(x, y);
            const after = this.options.getPosition();
            return { x: after.x - before.x, y: after.y - before.y };
        });
    }
    destroy(): void {
        if (this.destroyed) return;
        this.setEnabled(false);
        this.destroyed = true;
        this.cancel();
        this.surfaces = [];
    }
    private move(dx: number, dy: number): boolean {
        if (this.destroyed || !Number.isFinite(dx) || !Number.isFinite(dy)) return false;
        const before = this.options.getPosition();
        const bounds = this.options.getBounds();
        const x = Math.max(0, Math.min(bounds.maxX, before.x + dx));
        const y = Math.max(0, Math.min(bounds.maxY, before.y + dy));
        if (before.x === x && before.y === y) return false;
        this.options.writePosition(x, y);
        const after = this.options.getPosition();
        return before.x !== after.x || before.y !== after.y;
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
                ? this.options.rowHeight
                : event.deltaMode === 2
                  ? bounds.height
                  : 1;
        const xFactor = event.deltaMode === 2 ? bounds.width : factor;
        if (this.options.moveNative(event.deltaX * xFactor, event.deltaY * factor)) {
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
        const consumed = this.move(this.touch.x - point.clientX, this.touch.y - point.clientY);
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
