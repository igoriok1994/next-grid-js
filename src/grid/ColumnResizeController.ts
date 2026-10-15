import { shouldIgnoreGridKey } from './GridKeyboardController.ts';

interface ResizeColumn {
    readonly colId: string;
    readonly width: number;
    readonly minWidth: number;
    readonly maxWidth?: number;
    readonly isResizable: boolean;
}

type WidthConstraints = Pick<ResizeColumn, 'width' | 'minWidth' | 'maxWidth'>;
type Direction = 'ltr' | 'rtl';

export function getPointerResizeWidth(
    column: WidthConstraints,
    width: number,
    start: number,
    current: number,
    direction: Direction,
): number {
    return constrain(column, width + (current - start) * (direction === 'rtl' ? -1 : 1));
}

export function getKeyboardResizeWidth(
    column: WidthConstraints,
    key: string,
    shift: boolean,
    direction: Direction,
): number | null {
    if (key === 'Home') return column.minWidth;
    if (key === 'End') return column.maxWidth ?? null;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null;
    const delta =
        (key === 'ArrowRight' ? 1 : -1) * (direction === 'rtl' ? -1 : 1) * (shift ? 1 : 10);
    return constrain(column, column.width + delta);
}

function constrain(column: WidthConstraints, width: number): number {
    return Math.max(column.minWidth, Math.min(column.maxWidth ?? Infinity, width));
}

export interface ColumnResizeControllerOptions {
    readonly root: HTMLElement;
    readonly header: HTMLElement;
    readonly getColumn: (id: string) => ResizeColumn | undefined;
    readonly getLayoutVersion: () => number;
    readonly getDirection: () => Direction;
    readonly onWidth: (id: string, width: number) => void;
    readonly onAutoSize?: (id: string) => void;
}

interface Gesture {
    readonly id: string;
    readonly pointerId: number;
    readonly handle: HTMLElement;
    readonly column: ResizeColumn;
    readonly startX: number;
    readonly edge: number;
    readonly version: number;
    width: number;
}

export class ColumnResizeController {
    private readonly guide: HTMLElement;
    private gesture: Gesture | null = null;
    private destroyed = false;
    private readonly options: ColumnResizeControllerOptions;

    constructor(options: ColumnResizeControllerOptions) {
        this.options = options;
        this.guide = options.root.ownerDocument.createElement('div');
        this.guide.className = 'grid-column-resize-guide';
        this.guide.hidden = true;
        this.guide.setAttribute('aria-hidden', 'true');
        options.root.appendChild(this.guide);
        options.header.addEventListener('pointerdown', this.onDown);
        options.header.addEventListener('pointermove', this.onMove);
        options.header.addEventListener('pointerup', this.onUp);
        options.header.addEventListener('pointercancel', this.onCancel);
        options.header.addEventListener('lostpointercapture', this.onCancel);
        options.header.addEventListener('keydown', this.onKey);
        options.header.addEventListener('dblclick', this.onDoubleClick);
        options.root.ownerDocument.addEventListener('keydown', this.onEscape);
    }

    validateActive(): void {
        const gesture = this.gesture;
        if (
            gesture &&
            (gesture.version !== this.options.getLayoutVersion() ||
                gesture.handle.closest<HTMLElement>('.grid-header-cell')?.dataset.columnId !==
                    gesture.id ||
                !gesture.handle.isConnected)
        )
            this.cancel();
    }

    cancel(): void {
        const gesture = this.gesture;
        this.gesture = null;
        this.guide.hidden = true;
        if (gesture?.handle.hasPointerCapture(gesture.pointerId))
            gesture.handle.releasePointerCapture(gesture.pointerId);
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.cancel();
        const header = this.options.header;
        header.removeEventListener('pointerdown', this.onDown);
        header.removeEventListener('pointermove', this.onMove);
        header.removeEventListener('pointerup', this.onUp);
        header.removeEventListener('pointercancel', this.onCancel);
        header.removeEventListener('lostpointercapture', this.onCancel);
        header.removeEventListener('keydown', this.onKey);
        header.removeEventListener('dblclick', this.onDoubleClick);
        this.options.root.ownerDocument.removeEventListener('keydown', this.onEscape);
        this.guide.remove();
    }

    private target(target: EventTarget | null): HTMLElement | null {
        const ElementClass = this.options.root.ownerDocument.defaultView?.Element;
        if (!ElementClass || !(target instanceof ElementClass)) return null;
        const handle = target.closest<HTMLElement>('.grid-column-resize-handle');
        return handle && this.options.header.contains(handle) ? handle : null;
    }

    private readonly onDown = (event: PointerEvent): void => {
        if (this.destroyed || event.button !== 0 || this.gesture) return;
        const handle = this.target(event.target);
        const id = handle?.closest<HTMLElement>('.grid-header-cell')?.dataset.columnId;
        const column = id ? this.options.getColumn(id) : undefined;
        if (!handle || !column?.isResizable) return;
        const root = this.options.root.getBoundingClientRect();
        const bounds = handle.getBoundingClientRect();
        event.preventDefault();
        event.stopPropagation();
        handle.focus({ preventScroll: true });
        try {
            handle.setPointerCapture(event.pointerId);
        } catch {
            return;
        }
        this.gesture = {
            id: column.colId,
            pointerId: event.pointerId,
            handle,
            column,
            startX: event.clientX,
            edge: (bounds.left + bounds.right) / 2 - root.left,
            version: this.options.getLayoutVersion(),
            width: column.width,
        };
        this.guide.style.left = `${this.gesture.edge}px`;
        this.guide.hidden = false;
    };

    private readonly onMove = (event: PointerEvent): void => {
        this.validateActive();
        const gesture = this.gesture;
        if (!gesture || gesture.pointerId !== event.pointerId) return;
        event.preventDefault();
        const direction = this.options.getDirection();
        gesture.width = getPointerResizeWidth(
            gesture.column,
            gesture.column.width,
            gesture.startX,
            event.clientX,
            direction,
        );
        const delta = (gesture.width - gesture.column.width) * (direction === 'rtl' ? -1 : 1);
        this.guide.style.left = `${gesture.edge + delta}px`;
    };

    private readonly onUp = (event: PointerEvent): void => {
        this.onMove(event);
        const gesture = this.gesture;
        if (!gesture || gesture.pointerId !== event.pointerId) return;
        this.cancel();
        this.options.onWidth(gesture.id, gesture.width);
    };

    private readonly onCancel = (event: PointerEvent): void => {
        if (this.gesture?.pointerId === event.pointerId) this.cancel();
    };

    private readonly onEscape = (event: KeyboardEvent): void => {
        if (event.key !== 'Escape' || !this.gesture) return;
        event.preventDefault();
        this.cancel();
    };

    private readonly onKey = (event: KeyboardEvent): void => {
        if (shouldIgnoreGridKey(event) || event.ctrlKey || event.metaKey || event.altKey) return;
        const handle = this.target(event.target);
        const id = handle?.closest<HTMLElement>('.grid-header-cell')?.dataset.columnId;
        const column = id ? this.options.getColumn(id) : undefined;
        if (!column?.isResizable) return;
        const width = getKeyboardResizeWidth(
            column,
            event.key,
            event.shiftKey,
            this.options.getDirection(),
        );
        if (width === null) return;
        event.preventDefault();
        event.stopPropagation();
        this.cancel();
        this.options.onWidth(column.colId, width);
    };

    private readonly onDoubleClick = (event: MouseEvent): void => {
        const id = this.target(event.target)?.closest<HTMLElement>('.grid-header-cell')?.dataset
            .columnId;
        if (!id || !this.options.getColumn(id)?.isResizable) return;
        event.preventDefault();
        event.stopPropagation();
        this.cancel();
        this.options.onAutoSize?.(id);
    };
}
