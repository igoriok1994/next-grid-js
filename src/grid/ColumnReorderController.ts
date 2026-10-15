import type { ColumnState } from '../types';
import { shouldIgnoreGridKey } from './GridKeyboardController.ts';

interface Leaf {
    readonly colId: string;
    readonly width: number;
}
interface MovableColumn {
    readonly colId: string;
    readonly name: string;
    readonly isMovable: boolean;
}

export function getDropTargetIndex(
    state: Readonly<ColumnState>,
    visible: readonly Leaf[],
    offsets: readonly number[],
    id: string,
    x: number,
): number {
    const original = state.columns.findIndex((column) => column.colId === id);
    const own = visible.findIndex((column) => column.colId === id);
    if (own >= 0 && x >= offsets[own] && x <= offsets[own] + visible[own].width) return original;
    const remaining = state.columns.filter((column) => column.colId !== id);
    for (let i = 0; i < visible.length; i++) {
        if (visible[i].colId !== id && x < offsets[i] + visible[i].width / 2) {
            const index = remaining.findIndex((column) => column.colId === visible[i].colId);
            if (index >= 0) return index;
        }
    }
    for (let index = visible.length - 1; index >= 0; index--) {
        if (visible[index].colId !== id) {
            const target = remaining.findIndex((column) => column.colId === visible[index].colId);
            if (target >= 0) return target + 1;
        }
    }
    return original;
}

export interface ColumnReorderControllerOptions {
    readonly root: HTMLElement;
    readonly header: HTMLElement;
    readonly getColumn: (id: string) => MovableColumn | undefined;
    readonly getState: () => Readonly<ColumnState>;
    readonly getLayout: (id: string) => {
        readonly columns: readonly Leaf[];
        readonly offsets: readonly number[];
        readonly totalWidth: number;
    };
    readonly getDirection: () => 'ltr' | 'rtl';
    readonly getSurface: (id: string) => {
        readonly left: number;
        readonly right: number;
        readonly scrollable: boolean;
    };
    readonly getScrollOffset: (id: string) => number;
    readonly writeScrollOffset: (offset: number) => void;
    readonly getLayoutVersion: () => number;
    readonly onMove: (id: string, index: number) => void;
    readonly requestFrame: () => void;
}

interface Drag {
    readonly id: string;
    readonly pointerId: number;
    readonly handle: HTMLElement;
    readonly startX: number;
    readonly rootLeft: number;
    readonly viewportLeft: number;
    readonly viewportRight: number;
    readonly scrollable: boolean;
    readonly direction: 'ltr' | 'rtl';
    readonly version: number;
    x: number;
    target: number;
    active: boolean;
}

export class ColumnReorderController {
    private readonly options: ColumnReorderControllerOptions;
    private readonly preview: HTMLElement;
    private readonly indicator: HTMLElement;
    private drag: Drag | null = null;
    private destroyed = false;

    constructor(options: ColumnReorderControllerOptions) {
        this.options = options;
        this.preview = options.root.ownerDocument.createElement('div');
        this.preview.className = 'grid-column-drag-preview';
        this.preview.hidden = true;
        this.indicator = options.root.ownerDocument.createElement('div');
        this.indicator.className = 'grid-column-drop-indicator';
        this.indicator.hidden = true;
        this.preview.setAttribute('aria-hidden', 'true');
        this.indicator.setAttribute('aria-hidden', 'true');
        options.root.append(this.preview, this.indicator);
        options.header.addEventListener('pointerdown', this.onDown);
        options.root.addEventListener('pointermove', this.onPointerMove);
        options.root.addEventListener('pointerup', this.onUp);
        options.root.addEventListener('pointercancel', this.onCancel);
        options.root.addEventListener('lostpointercapture', this.onCancel);
        options.header.addEventListener('keydown', this.onKey);
        options.root.ownerDocument.addEventListener('keydown', this.onEscape);
    }

    onFrame(): void {
        this.validateActive();
        const drag = this.drag;
        if (!drag?.active) return;
        const layout = this.options.getLayout(drag.id);
        const width = drag.viewportRight - drag.viewportLeft;
        const scrollLeft = this.options.getScrollOffset(drag.id);
        const delta =
            (drag.x < drag.viewportLeft + 32 ? -12 : drag.x > drag.viewportRight - 32 ? 12 : 0) *
            (drag.direction === 'rtl' ? -1 : 1);
        let nextScroll = drag.scrollable
            ? Math.max(0, Math.min(Math.max(0, layout.totalWidth - width), scrollLeft + delta))
            : scrollLeft;
        if (nextScroll !== scrollLeft) {
            this.options.writeScrollOffset(nextScroll);
            nextScroll = this.options.getScrollOffset(drag.id);
            this.options.requestFrame();
        }
        const point = Math.max(
            0,
            Math.min(
                width,
                drag.direction === 'rtl' ? drag.viewportRight - drag.x : drag.x - drag.viewportLeft,
            ),
        );
        const x = nextScroll + point;
        const state = this.options.getState();
        drag.target = getDropTargetIndex(state, layout.columns, layout.offsets, drag.id, x);
        const remaining = state.columns.filter((column) => column.colId !== drag.id);
        const targetId = remaining[drag.target]?.colId;
        const target = layout.columns.findIndex((column) => column.colId === targetId);
        const offset = target >= 0 ? layout.offsets[target] : layout.totalWidth;
        const physical =
            drag.direction === 'rtl'
                ? drag.viewportRight - offset + nextScroll
                : drag.viewportLeft + offset - nextScroll;
        this.indicator.style.left = `${physical - drag.rootLeft}px`;
        this.indicator.hidden = false;
    }

    validateActive(): void {
        const drag = this.drag;
        if (
            drag &&
            (drag.version !== this.options.getLayoutVersion() ||
                !this.options.root.isConnected ||
                (!drag.active &&
                    (!drag.handle.isConnected ||
                        drag.handle.closest<HTMLElement>('.grid-header-cell')?.dataset.columnId !==
                            drag.id)) ||
                !this.options.getColumn(drag.id)?.isMovable)
        )
            this.cancel();
    }

    cancel(): void {
        const drag = this.drag;
        this.drag = null;
        this.preview.hidden = true;
        this.indicator.hidden = true;
        this.preview.textContent = '';
        if (drag && this.options.root.hasPointerCapture(drag.pointerId))
            this.options.root.releasePointerCapture(drag.pointerId);
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.cancel();
        const header = this.options.header;
        header.removeEventListener('pointerdown', this.onDown);
        this.options.root.removeEventListener('pointermove', this.onPointerMove);
        this.options.root.removeEventListener('pointerup', this.onUp);
        this.options.root.removeEventListener('pointercancel', this.onCancel);
        this.options.root.removeEventListener('lostpointercapture', this.onCancel);
        header.removeEventListener('keydown', this.onKey);
        this.options.root.ownerDocument.removeEventListener('keydown', this.onEscape);
        this.preview.remove();
        this.indicator.remove();
    }

    private target(target: EventTarget | null): HTMLElement | null {
        const ElementClass = this.options.root.ownerDocument.defaultView?.Element;
        if (!ElementClass || !(target instanceof ElementClass)) return null;
        const handle = target.closest<HTMLElement>('.grid-column-reorder-handle');
        return handle && this.options.header.contains(handle) ? handle : null;
    }

    private readonly onDown = (event: PointerEvent): void => {
        if (this.destroyed || event.button !== 0 || this.drag) return;
        const handle = this.target(event.target);
        const id = handle?.closest<HTMLElement>('.grid-header-cell')?.dataset.columnId;
        const column = id ? this.options.getColumn(id) : undefined;
        if (!handle || !column?.isMovable) return;
        const root = this.options.root.getBoundingClientRect();
        const viewport = this.options.getSurface(column.colId);
        if (viewport.right <= viewport.left) return;
        event.preventDefault();
        event.stopPropagation();
        handle.focus({ preventScroll: true });
        try {
            this.options.root.setPointerCapture(event.pointerId);
        } catch {
            return;
        }
        this.drag = {
            id: column.colId,
            pointerId: event.pointerId,
            handle,
            startX: event.clientX,
            x: event.clientX,
            rootLeft: root.left,
            viewportLeft: viewport.left,
            viewportRight: viewport.right,
            scrollable: viewport.scrollable,
            direction: this.options.getDirection(),
            version: this.options.getLayoutVersion(),
            target: this.options.getState().columns.findIndex((c) => c.colId === id),
            active: false,
        };
        this.preview.textContent = column.name;
    };

    private readonly onPointerMove = (event: PointerEvent): void => {
        this.validateActive();
        const drag = this.drag;
        if (!drag || drag.pointerId !== event.pointerId) return;
        drag.x = event.clientX;
        if (Math.abs(drag.x - drag.startX) >= 4) drag.active = true;
        if (!drag.active) return;
        event.preventDefault();
        this.preview.hidden = false;
        this.preview.style.left = `${drag.x - drag.rootLeft}px`;
        this.options.requestFrame();
    };

    private readonly onUp = (event: PointerEvent): void => {
        this.onPointerMove(event);
        const drag = this.drag;
        if (!drag || drag.pointerId !== event.pointerId) return;
        this.onFrame();
        this.cancel();
        if (drag.active) this.options.onMove(drag.id, drag.target);
    };

    private readonly onCancel = (event: PointerEvent): void => {
        if (this.drag?.pointerId === event.pointerId) this.cancel();
    };
    private readonly onEscape = (event: KeyboardEvent): void => {
        if (event.key !== 'Escape' || !this.drag) return;
        event.preventDefault();
        this.cancel();
    };
    private readonly onKey = (event: KeyboardEvent): void => {
        if (shouldIgnoreGridKey(event) || event.ctrlKey || event.metaKey || event.altKey) return;
        const handle = this.target(event.target);
        const id = handle?.closest<HTMLElement>('.grid-header-cell')?.dataset.columnId;
        if (!id || !this.options.getColumn(id)?.isMovable) return;
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        event.stopPropagation();
        this.cancel();
        const state = this.options.getState();
        const index = state.columns.findIndex((column) => column.colId === id);
        const target = Math.max(
            0,
            Math.min(
                state.columns.length - 1,
                index +
                    (event.key === 'ArrowRight' ? 1 : -1) *
                        (this.options.getDirection() === 'rtl' ? -1 : 1),
            ),
        );
        this.options.onMove(id, target);
    };
}
