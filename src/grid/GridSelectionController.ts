import { DEFAULT_GRID_TEXT } from '../locale/GridText.ts';
import {
    advanceSelectionAutoscroll,
    hitTestSelectionCell,
    type SelectionHit,
    type SelectionHitContext,
    type SelectionPoint,
} from '../rendering/ViewportNavigation.ts';
import type { FillSelection } from '../data/client/CellFill.ts';

export interface CellSelectionPreview {
    readonly first: number;
    readonly last: number;
    readonly colIds: ReadonlySet<string>;
    readonly add: boolean;
    readonly excludedRangeId?: string;
}

export interface SelectionFrame<T extends object> extends SelectionHitContext<T> {
    readonly left: number;
    readonly top: number;
    readonly physicalTop: number;
    readonly maxPhysicalTop: number;
    readonly writeOffsets: (
        left: number,
        top: number,
    ) => Readonly<{ logicalLeft: number; logicalTop: number; physicalTop: number }>;
}

interface RowSelectionControllerOptions {
    /** The grid's texts; English when omitted. */
    readonly text?: import('../locale/GridText.ts').GridText;
    readonly fill?: {
        readonly getSource: () => Readonly<FillSelection> | null;
        readonly getStamp: () => string;
        readonly getCell: (hit: Readonly<SelectionHit>) => HTMLElement | null;
        readonly onFill: (source: Readonly<FillSelection>, target: Readonly<FillSelection>) => void;
    };
    readonly root: HTMLElement;
    readonly getPointerRow?: (event: MouseEvent) => number | undefined;
    readonly selectOnRowClick: boolean;
    readonly cellSelectionEnabled: boolean;
    readonly showCheckbox?: boolean;
    readonly rangeEnabled?: boolean;
    readonly getStamp?: () => string;
    readonly getRowKey?: (displayIndex: number) => string | undefined;
    readonly canStartRange?: (hit: Readonly<SelectionHit>, add: boolean) => boolean;
    readonly getRangeAnchor?: (
        hit: Readonly<SelectionHit>,
    ) => Readonly<SelectionHit & { rangeId?: string | null }>;
    readonly onDrag?: (
        start: Readonly<SelectionHit>,
        end: Readonly<SelectionHit>,
        action: 'replace' | 'add' | 'extend',
    ) => boolean;
    readonly cancelMotion?: () => void;
    readonly requestFrame?: () => void;
    readonly guardDom?: (operation: () => void) => void;
    readonly onCheckbox?: (displayIndex: number, colId: string, extend: boolean) => boolean;
    /** A click in the selection column beside its checkbox; it toggles the row like the checkbox. */
    readonly onSelectionCell?: (displayIndex: number, colId: string, extend: boolean) => boolean;
    readonly onHeaderCheckbox?: () => void;
    readonly onRowClick: (
        displayIndex: number,
        colId: string,
        action: 'replace' | 'toggle' | 'extend',
    ) => boolean;
}

/** Delegated input resolves current logical ownership; it never retains a pooled cell. */
export class GridSelectionController {
    private options: RowSelectionControllerOptions | null;
    private gesture: {
        readonly id: number;
        readonly start: Readonly<SelectionHit>;
        readonly anchor: Readonly<SelectionHit & { rangeId?: string | null }>;
        readonly stamp: string;
        readonly startKey: string | undefined;
        readonly anchorKey: string | undefined;
        readonly action: 'replace' | 'add' | 'extend';
        readonly fill: Readonly<FillSelection> | null;
        readonly down: Readonly<SelectionPoint>;
        point: Readonly<SelectionPoint>;
        end: Readonly<SelectionHit>;
        dragging: boolean;
        released: boolean;
        time: number | null;
        carryX: number | null;
        carryY: number | null;
        nativeX: number | null;
        nativeY: number | null;
    } | null = null;
    private preview: Readonly<CellSelectionPreview> | null = null;
    private previewEnd: Readonly<SelectionHit> | null = null;
    private continuation = false;
    private captured = false;
    private suppressed: { id: number } | null = null;
    private fillHandle: HTMLElement | null = null;

    constructor(options: RowSelectionControllerOptions) {
        this.options = options;
        if (options.fill) {
            this.fillHandle = options.root.ownerDocument.createElement('span');
            this.fillHandle.className = 'grid-fill-handle';
            this.fillHandle.setAttribute('aria-hidden', 'true');
            this.fillHandle.title = (options.text ?? DEFAULT_GRID_TEXT).get('fillHandle');
        }
        if (options.selectOnRowClick || options.cellSelectionEnabled || options.showCheckbox) {
            options.root.addEventListener('pointerdown', this.onPointerDown);
            options.root.addEventListener('click', this.onClick);
        }
    }

    destroy(): void {
        this.cancel(false);
        this.fillHandle?.remove();
        this.fillHandle = null;
        this.options?.root.removeEventListener('click', this.onClick);
        this.options?.root.removeEventListener('pointerdown', this.onPointerDown);
        this.options = null;
        this.suppressed = null;
    }

    isActive(): boolean {
        return this.gesture !== null;
    }
    hasReleasedGesture(): boolean {
        return this.gesture?.released ?? false;
    }
    needsFrame(): boolean {
        return this.continuation;
    }
    getPreview(): Readonly<CellSelectionPreview> | null {
        return this.preview;
    }

    paintFillHandle(): void {
        const handle = this.fillHandle;
        const fill = this.options?.fill;
        if (!handle || !fill) return;
        const source = fill.getSource();
        const cell = source ? fill.getCell(source.end) : null;
        if (cell) {
            if (handle.parentElement !== cell) cell.appendChild(handle);
        } else handle.remove();
    }

    cancel(suppress = true): void {
        const options = this.options;
        const gesture = this.gesture;
        if (!options || !gesture) return;
        this.gesture = null;
        this.preview = null;
        this.previewEnd = null;
        this.continuation = false;
        if (suppress)
            this.suppressed = {
                id: gesture.id,
            };
        const document = options.root.ownerDocument;
        document.removeEventListener('pointermove', this.onGestureMove, true);
        document.removeEventListener('pointerup', this.onGestureUp, true);
        document.removeEventListener('pointercancel', this.onGestureCancel, true);
        document.removeEventListener('pointerdown', this.onOtherPointer, true);
        document.removeEventListener('keydown', this.onGestureKey, true);
        document.removeEventListener('focusin', this.onGestureFocus, true);
        document.defaultView?.removeEventListener('blur', this.onGestureCancel);
        options.root.removeEventListener('lostpointercapture', this.onLostCapture);
        const captured = this.captured;
        this.captured = false;
        if (captured)
            this.guardDom(() => {
                if (options.root.hasPointerCapture(gesture.id))
                    options.root.releasePointerCapture(gesture.id);
            });
        options.root.classList.remove('grid-range-dragging');
        options.requestFrame?.();
    }

    advance<T extends object>(frame: Readonly<SelectionFrame<T>>, time: number): void {
        const options = this.options;
        const gesture = this.gesture;
        if (!options || !gesture) return;
        if (
            !this.isGestureCurrent() ||
            !frame.layout.context.isMeasurable ||
            frame.bodyHeight <= 0
        ) {
            this.cancel();
            return;
        }
        if (!gesture.dragging) return;
        const point = { x: gesture.point.x - frame.left, y: gesture.point.y - frame.top };
        let logicalLeft = frame.logicalLeft;
        let logicalTop = frame.logicalTop;
        if (!gesture.released) {
            const scroll = advanceSelectionAutoscroll({
                point,
                centerLeft: frame.geometry.physicalLeftWidth,
                centerWidth: frame.geometry.centerWidth,
                rightPinnedWidth: frame.geometry.physicalRightWidth,
                height: frame.bodyHeight,
                x:
                    gesture.nativeX === frame.logicalLeft
                        ? (gesture.carryX ?? frame.logicalLeft)
                        : frame.logicalLeft,
                y:
                    gesture.nativeY === frame.physicalTop
                        ? (gesture.carryY ?? frame.physicalTop)
                        : frame.physicalTop,
                maxX: frame.geometry.maxScrollX,
                maxY: frame.maxPhysicalTop,
                direction: frame.layout.context.direction,
                previousTime: gesture.time,
                time,
            });
            if (scroll.cancelled) {
                this.cancel();
                return;
            }
            gesture.time = time;
            const actual = frame.writeOffsets(scroll.x, scroll.y);
            gesture.carryX = scroll.x;
            gesture.carryY = scroll.y;
            gesture.nativeX = actual.logicalLeft;
            gesture.nativeY = actual.physicalTop;
            logicalLeft = actual.logicalLeft;
            logicalTop = actual.logicalTop;
            this.continuation = scroll.continue;
        }
        const hit = hitTestSelectionCell({ ...frame, logicalLeft, logicalTop }, point);
        if (hit) gesture.end = hit;
        if (
            this.previewEnd?.displayIndex !== gesture.end.displayIndex ||
            this.previewEnd?.colId !== gesture.end.colId
        ) {
            const leaves = [
                ...frame.layout.start.columns,
                ...frame.layout.center.columns,
                ...frame.layout.end.columns,
            ].filter((column) => column.kind !== 'selection');
            const first = leaves.findIndex((column) => column.colId === gesture.anchor.colId);
            const last = leaves.findIndex((column) => column.colId === gesture.end.colId);
            const fillEnd = gesture.fill
                ? leaves.findIndex((column) => column.colId === gesture.fill!.end.colId)
                : first;
            if (first < 0 || last < 0 || fillEnd < 0) {
                this.cancel();
                return;
            }
            this.preview = {
                first: Math.min(
                    gesture.anchor.displayIndex,
                    gesture.end.displayIndex,
                    gesture.fill?.end.displayIndex ?? gesture.anchor.displayIndex,
                ),
                last: Math.max(
                    gesture.anchor.displayIndex,
                    gesture.end.displayIndex,
                    gesture.fill?.end.displayIndex ?? gesture.anchor.displayIndex,
                ),
                colIds: new Set(
                    leaves
                        .slice(Math.min(first, last, fillEnd), Math.max(first, last, fillEnd) + 1)
                        .map((column) => column.colId),
                ),
                add:
                    gesture.action === 'add' ||
                    Boolean(gesture.action === 'extend' && gesture.anchor.rangeId),
                excludedRangeId:
                    gesture.action === 'extend' ? (gesture.anchor.rangeId ?? undefined) : undefined,
            };
            this.previewEnd = gesture.end;
        }
        if (gesture.released) {
            const { start, end, action } = gesture;
            const preview = this.preview;
            this.cancel();
            if (gesture.fill && preview) {
                const ids = [...preview.colIds];
                options.fill?.onFill(gesture.fill, {
                    start: { displayIndex: preview.first, colId: ids[0] },
                    end: { displayIndex: preview.last, colId: ids.at(-1)! },
                });
            } else options.onDrag?.(start, end, action);
        }
    }

    private guardDom(operation: () => void): void {
        if (this.options?.guardDom) this.options.guardDom(operation);
        else operation();
    }

    private isGestureCurrent(): boolean {
        const options = this.options;
        const gesture = this.gesture;
        if (!options || !gesture) return false;
        if (
            (gesture.fill ? options.fill?.getStamp() : (options.getStamp?.() ?? '')) !==
            gesture.stamp
        )
            return false;
        return (
            !options.getRowKey ||
            (gesture.startKey !== undefined &&
                gesture.anchorKey !== undefined &&
                options.getRowKey(gesture.start.displayIndex) === gesture.startKey &&
                options.getRowKey(gesture.anchor.displayIndex) === gesture.anchorKey)
        );
    }

    private readonly onGestureMove = (event: PointerEvent): void => {
        const options = this.options;
        const gesture = this.gesture;
        if (!options || !gesture || event.pointerId !== gesture.id || event.defaultPrevented)
            return;
        if ((event.buttons & 1) === 0) {
            this.cancel();
            return;
        }
        gesture.point = { x: event.clientX, y: event.clientY };
        if (
            !gesture.dragging &&
            Math.hypot(event.clientX - gesture.down.x, event.clientY - gesture.down.y) >= 4
        ) {
            gesture.dragging = true;
            this.guardDom(() => {
                try {
                    options.root.setPointerCapture(gesture.id);
                    this.captured = true;
                } catch {
                    this.captured = false;
                }
            });
            options.root.classList.add('grid-range-dragging');
        }
        if (gesture.dragging) {
            event.preventDefault();
            options.requestFrame?.();
        }
    };

    private readonly onGestureUp = (event: PointerEvent): void => {
        const gesture = this.gesture;
        const options = this.options;
        if (!gesture || !options || gesture.id !== event.pointerId) return;
        if (!this.isGestureCurrent()) {
            this.cancel();
            return;
        }
        if (!gesture.dragging) {
            this.cancel(false);
            return;
        }
        gesture.point = { x: event.clientX, y: event.clientY };
        gesture.released = true;
        this.continuation = false;
        this.suppressed = { id: gesture.id };
        options.requestFrame?.();
    };
    private readonly onGestureCancel = (): void => {
        this.cancel();
    };
    private readonly onLostCapture = (event: PointerEvent): void => {
        if (event.pointerId === this.gesture?.id && this.captured && !this.gesture.released)
            this.cancel();
    };
    private readonly onOtherPointer = (event: PointerEvent): void => {
        if (event.pointerId !== this.gesture?.id || event.button !== 0) this.cancel();
    };
    private readonly onGestureKey = (event: KeyboardEvent): void => {
        // IME completion may report Escape with isComposing=false and legacy keyCode=229.
        if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
            event.preventDefault();
            event.stopPropagation();
            this.cancel();
        }
    };
    private readonly onGestureFocus = (event: FocusEvent): void => {
        const root = this.options?.root;
        const ElementClass = root?.ownerDocument.defaultView?.Element;
        if (
            root &&
            ElementClass &&
            event.target instanceof ElementClass &&
            (!root.contains(event.target) ||
                event.target.closest(
                    '.grid-editor, input, button, select, textarea, [contenteditable]',
                ))
        )
            this.cancel();
    };

    private getTarget(event: MouseEvent): Readonly<{ displayIndex: number; colId: string }> | null {
        const options = this.options;
        if (!options || event.defaultPrevented || event.button !== 0 || event.altKey) return null;
        const ElementClass = options.root.ownerDocument.defaultView?.Element;
        if (!ElementClass || !(event.target instanceof ElementClass)) return null;
        if (
            event.target.closest(
                '.grid-editor, input, button, select, textarea, a, [contenteditable]:not([contenteditable="false"])',
            )
        )
            return null;
        const cell = event.target.closest<HTMLElement>('.grid-cell');
        const row = cell?.closest<HTMLElement>('.grid-row');
        if (
            !cell ||
            !row ||
            !options.root.contains(cell) ||
            cell.closest('[role="grid"], [role="treegrid"]') !== options.root
        )
            return null;
        const displayIndex = options.getPointerRow?.(event) ?? Number(row.dataset.rowIndex);
        const colId = cell.dataset.columnId;
        if (!colId || !Number.isSafeInteger(displayIndex) || displayIndex < 0) return null;
        return { displayIndex, colId };
    }

    /** Whether the event is in a body cell of the selection column; call after `getTarget`. */
    private isSelectionCell(event: MouseEvent): boolean {
        return (
            this.options?.showCheckbox === true &&
            (event.target as Element)
                .closest('.grid-cell')!
                .classList.contains('grid-selection-column')
        );
    }

    private readonly onPointerDown = (event: PointerEvent): void => {
        this.suppressed = null;
        const options = this.options;
        if (this.gesture) this.cancel(false);
        const target = this.getTarget(event);
        const fromFill = event.target === this.fillHandle && this.fillHandle !== null;
        const source = fromFill ? (options?.fill?.getSource() ?? null) : null;
        if (
            fromFill &&
            (!source || options?.fill?.getCell(source.end) !== this.fillHandle?.parentElement)
        ) {
            event.preventDefault();
            return;
        }
        if (
            options?.rangeEnabled &&
            target &&
            event.isPrimary &&
            (event.pointerType === 'mouse' || event.pointerType === 'pen')
        ) {
            const action = source
                ? 'replace'
                : event.shiftKey
                  ? 'extend'
                  : event.ctrlKey || event.metaKey
                    ? 'add'
                    : 'replace';
            if (source || options.canStartRange?.(target, action === 'add')) {
                const anchor =
                    source?.start ??
                    (action === 'extend' ? (options.getRangeAnchor?.(target) ?? target) : target);
                this.gesture = {
                    id: event.pointerId,
                    start: target,
                    anchor,
                    stamp: source ? options.fill!.getStamp() : (options.getStamp?.() ?? ''),
                    startKey: options.getRowKey?.(target.displayIndex),
                    anchorKey: options.getRowKey?.(anchor.displayIndex),
                    action,
                    fill: source,
                    down: { x: event.clientX, y: event.clientY },
                    point: { x: event.clientX, y: event.clientY },
                    end: target,
                    dragging: false,
                    released: false,
                    time: null,
                    carryX: null,
                    carryY: null,
                    nativeX: null,
                    nativeY: null,
                };
                options.cancelMotion?.();
                const document = options.root.ownerDocument;
                document.addEventListener('pointermove', this.onGestureMove, {
                    capture: true,
                    passive: false,
                });
                document.addEventListener('pointerup', this.onGestureUp, true);
                document.addEventListener('pointercancel', this.onGestureCancel, true);
                document.addEventListener('pointerdown', this.onOtherPointer, true);
                document.addEventListener('keydown', this.onGestureKey, true);
                document.addEventListener('focusin', this.onGestureFocus, true);
                document.defaultView?.addEventListener('blur', this.onGestureCancel);
                options.root.addEventListener('lostpointercapture', this.onLostCapture);
            }
        }
        // Defer native composite focus to the one accepted row-click command. Native controls
        // and touch retain their own input behavior; cancellation does not commit selection.
        if (
            (this.options?.selectOnRowClick ||
                this.options?.cellSelectionEnabled ||
                (target && this.isSelectionCell(event))) &&
            (event.pointerType === 'mouse' || event.pointerType === 'pen') &&
            target
        )
            event.preventDefault();
    };

    private readonly onClick = (event: MouseEvent): void => {
        const options = this.options;
        if (event.target === this.fillHandle && this.fillHandle !== null) {
            this.suppressed = null;
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        const Pointer = options?.root.ownerDocument.defaultView?.PointerEvent;
        if (
            this.suppressed &&
            event.detail > 0 &&
            (!Pointer || !(event instanceof Pointer) || event.pointerId === this.suppressed.id)
        ) {
            this.suppressed = null;
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        const Input = options?.root.ownerDocument.defaultView?.HTMLInputElement;
        const input = Input && event.target instanceof Input ? event.target : null;
        if (
            options?.showCheckbox &&
            input &&
            options.root.contains(input) &&
            input.closest('[role="grid"], [role="treegrid"]') === options.root
        ) {
            if (input.disabled || event.defaultPrevented) return;
            if (event.altKey) {
                event.preventDefault();
                return;
            }
            if (input.classList.contains('grid-header-checkbox')) {
                options.onHeaderCheckbox?.();
                return;
            }
            if (input.classList.contains('grid-row-checkbox')) {
                const colId = input.closest<HTMLElement>('.grid-cell')?.dataset.columnId;
                const index = Number(input.closest<HTMLElement>('.grid-row')?.dataset.rowIndex);
                if (colId && Number.isSafeInteger(index) && index >= 0) {
                    try {
                        if (!options.onCheckbox?.(index, colId, event.shiftKey))
                            event.preventDefault();
                    } catch (error) {
                        event.preventDefault();
                        throw error;
                    }
                }
                return;
            }
        }
        if (!options) return;
        const target = this.getTarget(event);
        // The selection column holds only the checkbox, so the whole cell works as the checkbox,
        // whether or not row clicks select.
        if (target && this.isSelectionCell(event)) {
            if (options.onSelectionCell?.(target.displayIndex, target.colId, event.shiftKey))
                event.preventDefault();
            return;
        }
        if (!options.selectOnRowClick && !options.cellSelectionEnabled) return;
        if (!target) return;
        const action = event.shiftKey
            ? 'extend'
            : event.ctrlKey || event.metaKey
              ? 'toggle'
              : 'replace';
        if (options.onRowClick(target.displayIndex, target.colId, action)) event.preventDefault();
    };
}
