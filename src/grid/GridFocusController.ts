import type { FocusPosition } from '../types.ts';
import type { RegionFocusPosition, PinnedRowRegion } from '../types/layout';
import { focusPositionsEqual } from '../model/FocusModel.ts';
import { resolveNearestLeaf } from '../model/GridNavigation';

function isBodyControl(element: HTMLElement | null): boolean {
    return Boolean(
        element &&
        (element.classList.contains('grid-row-checkbox') ||
            element.classList.contains('grid-group-toggle') ||
            element.classList.contains('grid-detail-toggle')),
    );
}

export interface GridFocusControllerOptions {
    /** The grid's texts. */
    readonly text: import('../locale/GridText.ts').GridText;
    readonly root: HTMLElement;
    readonly ownedUiRoot?: HTMLElement;
    readonly isOwnedPopup?: (target: HTMLElement) => boolean;
    readonly ariaLabel?: string;
    readonly ariaLabelledBy?: string;
    readonly getPosition: () => Readonly<FocusPosition>;
    readonly getBoundTarget: (position: NonNullable<FocusPosition>) => HTMLElement | null;
    readonly getHeaderControls: (colId: string) => readonly HTMLElement[];
    readonly getBodyControl?: (
        position: Extract<NonNullable<FocusPosition>, { kind: 'cell' | 'pivotResult' }>,
    ) => HTMLElement | null;
    readonly getRegionControl?: (position: Readonly<RegionFocusPosition>) => HTMLElement | null;
    readonly onRegionCellClick?: (
        region: PinnedRowRegion,
        rank: number,
        colId: string,
        focusDom: boolean,
    ) => boolean;
    readonly getColumnOrder: () => readonly string[];
    readonly hasHeaderControls: (colId: string) => boolean;
    readonly canOpenMenu: (colId: string) => boolean;
    readonly openMenu: (colId: string) => boolean;
    readonly onHeaderReturn: (colId: string, previousColIds: readonly string[]) => string | null;
    readonly cancelHeaderGestures: () => void;
    /** `pointer` is true when a mouse, pen or touch press caused the implicit root focus. */
    readonly onEntry: (pointer: boolean) => void;
    readonly onBodyCellClick?: (displayIndex: number, colId: string) => boolean;
    readonly requestFrame: () => void;
    readonly focusElement?: (element: HTMLElement) => void;
}

/**
 * Set on the navigation root after a pointer press and removed by the next key. Header focus
 * reached with the pointer then has no outline; keyboard focus keeps it.
 */
const POINTER_MODALITY = 'grid-pointer-modality';
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph']);

/** DOM ownership only; logical focus, visibility and scheduling belong to their existing owners. */
export class GridFocusController {
    private options: GridFocusControllerOptions | null;
    private explicitFocus = false;
    /** A mouse button is down after a press inside the grid's own UI. */
    private modalityPressed = false;
    // Set by a press inside the root until the focus it causes, a release, or a blur.
    private pointerEntry = false;
    private revision = '';
    private control: { colId: string; key: string; previousColIds: readonly string[] } | null =
        null;
    private pendingControl = false;
    private bodyControl: Extract<
        NonNullable<FocusPosition>,
        { kind: 'cell' | 'pivotResult' }
    > | null = null;
    private pendingBodyControl = false;
    declare private regionControl?: Readonly<RegionFocusPosition>;
    declare private pendingRegionControl?: boolean;
    private headerAnchor: { colId: string; previousColIds: readonly string[] } | null = null;
    private pendingHeader: { colId: string; kind: 'menu' | 'controls' } | null = null;

    constructor(options: GridFocusControllerOptions) {
        this.options = options;
        options.root.tabIndex = 0;
        if (options.ariaLabelledBy)
            options.root.setAttribute('aria-labelledby', options.ariaLabelledBy);
        else
            options.root.setAttribute(
                'aria-label',
                options.ariaLabel ?? options.text.get('ariaGrid'),
            );
        options.root.addEventListener('mousedown', this.onPointerPress, true);
        options.root.addEventListener('mouseup', this.onPointerRelease, true);
        (options.ownedUiRoot ?? options.root).addEventListener(
            'mousedown',
            this.onModalityPress,
            true,
        );
        (options.ownedUiRoot ?? options.root).addEventListener('keydown', this.onModalityKey, true);
        options.root.addEventListener('focus', this.onFocus);
        options.root.addEventListener('blur', this.onBlur);
        options.root.addEventListener('keydown', this.onContentKey);
        if (options.onBodyCellClick || options.onRegionCellClick)
            options.root.addEventListener('click', this.onBodyCellClick);
        (options.ownedUiRoot ?? options.root).addEventListener('focusin', this.onFocusIn);
        (options.ownedUiRoot ?? options.root).addEventListener('focusout', this.onFocusOut);
    }

    ownsNavigationFocus(): boolean {
        return (
            this.options !== null &&
            this.options.root.ownerDocument.activeElement === this.options.root
        );
    }

    requestDomFocus(): void {
        this.regionControl = undefined;
        this.pendingRegionControl = false;
        this.bodyControl = null;
        this.pendingBodyControl = false;
        this.control = null;
        this.pendingControl = false;
        this.headerAnchor = null;
        this.pendingHeader = null;
        this.focusRoot();
        this.afterBind();
    }

    /**
     * Gives the navigation root DOM focus as an explicit handoff, for example when a menu closes.
     * It is not a new entry, so the logical focus stays and nothing scrolls into view.
     */
    returnRootFocus(): void {
        this.focusRoot();
    }

    private focusRoot(): void {
        const options = this.options;
        if (!options) return;
        this.explicitFocus = true;
        try {
            this.focusElement(options.root);
        } finally {
            this.explicitFocus = false;
        }
    }

    private focusElement(element: HTMLElement): void {
        if (this.options?.focusElement) this.options.focusElement(element);
        else element.focus({ preventScroll: true });
    }

    beforePresentation(): void {
        const options = this.options;
        if (!options) return;
        const active = this.element(options.root.ownerDocument.activeElement);
        if (!active || !options.root.contains(active)) return;
        if (this.control && active.closest('[data-header-control]')) {
            this.pendingControl = true;
            this.focusRoot();
        } else if (this.regionControl && active.closest('.grid-pinned-rows')) {
            this.pendingRegionControl = true;
            this.focusRoot();
        } else if (this.bodyControl && isBodyControl(active)) {
            this.pendingBodyControl = true;
            this.focusRoot();
        }
        this.clearDescendant();
    }

    handleControlKey(event: KeyboardEvent): boolean {
        const options = this.options;
        if (!options || event.ctrlKey || event.metaKey || event.altKey) return false;
        const target = this.element(event.target);
        if (target?.closest('.grid-column-menu')) return false;
        if (this.ownsNavigationFocus()) {
            const position = options.getPosition();
            if (
                position?.kind === 'region' &&
                !event.shiftKey &&
                (event.key === 'F2' || event.key === 'Enter')
            ) {
                this.regionControl = position;
                const control = options.getRegionControl?.(position);
                if (control) this.focusElement(control);
                else {
                    this.pendingRegionControl = true;
                    options.requestFrame();
                }
                return true;
            }
            if (position?.kind === 'fullWidth' && !event.shiftKey) {
                if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') return true;
                if (event.key === 'Enter' || event.key === 'F2') {
                    const content = options.getBoundTarget(position);
                    if (!content) return false;
                    this.focusElement(content);
                    return true;
                }
            }
            if (
                event.key === 'F2' &&
                !event.shiftKey &&
                (position?.kind === 'cell' || position?.kind === 'pivotResult')
            ) {
                const control = options.getBodyControl?.(position);
                if (!control) return false;
                this.bodyControl = { ...position };
                this.focusElement(control);
                return true;
            }
            if (event.key !== 'F2' || event.shiftKey || position?.kind !== 'header') return false;
            const first = options.getHeaderControls(position.colId)[0];
            if (!first) {
                if (!options.hasHeaderControls(position.colId)) return false;
                this.pendingHeader = { colId: position.colId, kind: 'controls' };
                options.requestFrame();
                return true;
            }
            this.focusElement(first);
            return true;
        }
        if (target && isBodyControl(target)) {
            const position = options.getPosition();
            if (
                (position?.kind !== 'cell' && position?.kind !== 'pivotResult') ||
                options.getBodyControl?.(position) !== target
            )
                return false;
            if (event.key === 'Escape' || (event.key === 'F2' && !event.shiftKey)) {
                this.requestDomFocus();
                return true;
            }
            return false;
        }
        if (!this.control || !target?.closest('[data-header-control]')) return false;
        if (event.key === 'Escape' || event.key === 'F2') {
            options.cancelHeaderGestures();
            options.onHeaderReturn(this.control.colId, this.control.previousColIds);
            if (this.canRestoreFocus()) this.requestDomFocus();
            return true;
        }
        if (event.key !== 'Tab') return false;
        const controls = options.getHeaderControls(this.control.colId);
        if (controls.length === 0) return false;
        const index = controls.indexOf(target.closest<HTMLElement>('[data-header-control]')!);
        this.focusElement(
            controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length],
        );
        return true;
    }

    captureHeaderAnchor(colId: string): void {
        const options = this.options;
        if (options) this.headerAnchor = { colId, previousColIds: options.getColumnOrder() };
    }

    requestHeaderMenu(colId: string): boolean {
        const options = this.options;
        if (!options || !this.ownsNavigationFocus() || !options.canOpenMenu(colId)) return false;
        this.captureHeaderAnchor(colId);
        if (options.getBoundTarget({ kind: 'header', colId })) options.openMenu(colId);
        else {
            this.pendingHeader = { colId, kind: 'menu' };
            options.requestFrame();
        }
        return true;
    }

    restoreHeaderFocus(colId: string): void {
        const options = this.options;
        if (!options || !this.canRestoreFocus()) return;
        const control = this.control;
        const previous = control?.previousColIds ?? this.headerAnchor?.previousColIds ?? [];
        this.headerAnchor = null;
        // Native menu focus must return to an available control, not an offscreen pool slot.
        const anchor =
            control?.key === 'menu'
                ? resolveNearestLeaf(
                      colId,
                      options
                          .getColumnOrder()
                          .filter((id) => options.getHeaderControls(id).length > 0),
                      previous,
                  )
                : colId;
        const resolved = anchor ? options.onHeaderReturn(anchor, previous) : null;
        if (!this.canRestoreFocus()) return;
        const controls = resolved ? options.getHeaderControls(resolved) : [];
        if (control && resolved && controls.length) {
            const target =
                controls.find((target) => target.dataset.headerControl === control.key) ??
                controls[0];
            this.focusElement(target);
        } else this.requestDomFocus();
    }

    beforeBind(revision: string): void {
        const options = this.options;
        if (!options) return;
        const active = this.element(options.root.ownerDocument.activeElement);
        if (
            this.regionControl &&
            (revision !== this.revision || !options.getBoundTarget(this.regionControl)) &&
            active?.closest('.grid-pinned-rows') &&
            active.closest('.grid-interaction-root') === options.root
        ) {
            this.pendingRegionControl = true;
            this.focusRoot();
        }
        if (
            this.bodyControl &&
            (revision !== this.revision || !options.getBodyControl?.(this.bodyControl)) &&
            isBodyControl(this.element(options.root.ownerDocument.activeElement))
        ) {
            this.pendingBodyControl = true;
            this.focusRoot();
        }
        // Move owned controls to the stable root before a pool release/reparent; restore only
        // if the root still owns focus after binding. No pooled element is retained as an anchor.
        if (
            this.control &&
            (revision !== this.revision ||
                options.getHeaderControls(this.control.colId).length === 0) &&
            this.element(options.root.ownerDocument.activeElement)?.closest('[data-header-control]')
        ) {
            this.pendingControl = true;
            this.focusRoot();
        }
        // Mapping/data changes can reuse the same display-position ID for a different row.
        if (
            revision !== this.revision ||
            this.getTarget()?.id !== options.root.getAttribute('aria-activedescendant')
        )
            this.clearDescendant();
        this.revision = revision;
    }

    afterBind(): void {
        const options = this.options;
        if (!options) return;
        if (this.pendingRegionControl) {
            this.pendingRegionControl = false;
            const current = options.getPosition();
            const control =
                current?.kind === 'region' &&
                this.regionControl &&
                focusPositionsEqual(current, this.regionControl)
                    ? options.getRegionControl?.(current)
                    : null;
            if (this.ownsNavigationFocus() && control) this.focusElement(control);
            else this.regionControl = undefined;
        }
        if (this.pendingBodyControl) {
            this.pendingBodyControl = false;
            const current = options.getPosition();
            const previous = this.bodyControl;
            const control =
                previous &&
                (current?.kind === 'cell' || current?.kind === 'pivotResult') &&
                focusPositionsEqual(current, previous)
                    ? options.getBodyControl?.(current)
                    : null;
            if (this.ownsNavigationFocus() && control) this.focusElement(control);
            else this.bodyControl = null;
        }
        if (this.pendingControl) {
            this.pendingControl = false;
            if (this.ownsNavigationFocus() && this.control)
                this.restoreHeaderFocus(this.control.colId);
            else this.control = null;
        }
        if (this.pendingHeader) {
            const pending = this.pendingHeader;
            const position = options.getPosition();
            if (
                !this.ownsNavigationFocus() ||
                position?.kind !== 'header' ||
                position.colId !== pending.colId
            )
                this.pendingHeader = null;
            else if (options.getBoundTarget(position)) {
                this.pendingHeader = null;
                if (pending.kind === 'menu') options.openMenu(pending.colId);
                else {
                    const control = options.getHeaderControls(pending.colId)[0];
                    if (control) this.focusElement(control);
                }
            }
        }
        const target = this.getTarget();
        if (!target) {
            this.clearDescendant();
            return;
        }
        if (options.root.getAttribute('aria-activedescendant') !== target.id)
            options.root.setAttribute('aria-activedescendant', target.id);
    }

    destroy(): void {
        const options = this.options;
        if (!options) return;
        this.clearDescendant();
        options.root.removeEventListener('mousedown', this.onPointerPress, true);
        options.root.removeEventListener('mouseup', this.onPointerRelease, true);
        (options.ownedUiRoot ?? options.root).removeEventListener(
            'mousedown',
            this.onModalityPress,
            true,
        );
        (options.ownedUiRoot ?? options.root).removeEventListener(
            'keydown',
            this.onModalityKey,
            true,
        );
        this.setPointerModality(false);
        options.root.ownerDocument.removeEventListener('mouseup', this.onModalityRelease, true);
        options.root.removeEventListener('focus', this.onFocus);
        options.root.removeEventListener('blur', this.onBlur);
        options.root.removeEventListener('keydown', this.onContentKey);
        options.root.removeEventListener('click', this.onBodyCellClick);
        (options.ownedUiRoot ?? options.root).removeEventListener('focusin', this.onFocusIn);
        (options.ownedUiRoot ?? options.root).removeEventListener('focusout', this.onFocusOut);
        options.root.removeAttribute('tabindex');
        options.root.removeAttribute('aria-label');
        options.root.removeAttribute('aria-labelledby');
        this.options = null;
        this.pointerEntry = false;
        this.regionControl = undefined;
        this.pendingRegionControl = false;
        this.revision = '';
        this.control = null;
        this.pendingControl = false;
        this.bodyControl = null;
        this.pendingBodyControl = false;
        this.headerAnchor = null;
        this.pendingHeader = null;
    }

    private readonly onContentKey = (event: KeyboardEvent): void => {
        const options = this.options;
        if (
            !options ||
            event.defaultPrevented ||
            event.isComposing ||
            event.key !== 'Escape' ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey
        )
            return;
        const target = this.element(event.target);
        const position = options.getPosition();
        if (
            !target ||
            (position?.kind !== 'fullWidth' && position?.kind !== 'region') ||
            target.closest('.grid-interaction-root') !== options.root ||
            !options.getBoundTarget(position)?.contains(target)
        )
            return;
        this.requestDomFocus();
        event.preventDefault();
        event.stopPropagation();
    };

    private readonly onBodyCellClick = (event: MouseEvent): void => {
        const options = this.options;
        const ElementClass = options?.root.ownerDocument.defaultView?.Element;
        if (
            (!options?.onBodyCellClick && !options?.onRegionCellClick) ||
            event.defaultPrevented ||
            event.button !== 0 ||
            event.altKey ||
            !ElementClass ||
            !(event.target instanceof ElementClass)
        )
            return;
        if (
            event.target.closest(
                '.grid-editor, input, button, select, textarea, a, [contenteditable]:not([contenteditable="false"])',
            )
        )
            return;
        const cell = event.target.closest<HTMLElement>('.grid-cell');
        const row = cell?.closest<HTMLElement>('.grid-row');
        const colId = cell?.dataset.columnId;
        const region = row?.dataset.pinnedRegion;
        if (
            (region === 'top' || region === 'bottom') &&
            cell &&
            row &&
            colId &&
            options.root.contains(cell) &&
            cell.closest('.grid-interaction-root') === options.root
        ) {
            const rank = Number(row.dataset.pinnedRowIndex);
            if (Number.isSafeInteger(rank) && rank >= 0)
                options.onRegionCellClick?.(region, rank, colId, true);
            return;
        }
        const displayIndex = Number(row?.dataset.rowIndex);
        if (
            !cell ||
            !row ||
            !colId ||
            !Number.isSafeInteger(displayIndex) ||
            displayIndex < 0 ||
            !options.root.contains(cell) ||
            cell.closest('[role="grid"], [role="treegrid"]') !== options.root
        )
            return;
        options.onBodyCellClick?.(displayIndex, colId);
    };

    private getTarget(): HTMLElement | null {
        const options = this.options;
        if (!options || !this.ownsNavigationFocus()) return null;
        const position = options.getPosition();
        if (!position) return null;
        const target = options.getBoundTarget(position);
        return target?.id && target.isConnected && options.root.contains(target) ? target : null;
    }

    private canRestoreFocus(): boolean {
        const options = this.options;
        const active = options?.root.ownerDocument.activeElement;
        return (
            options !== null &&
            (!active ||
                active === options.root.ownerDocument.body ||
                this.containsInteraction(this.element(active)))
        );
    }

    private containsInteraction(target: HTMLElement | null): boolean {
        const options = this.options;
        return Boolean(
            options && target && (options.root.contains(target) || options.isOwnedPopup?.(target)),
        );
    }

    private clearDescendant(): void {
        const root = this.options?.root;
        if (root?.hasAttribute('aria-activedescendant'))
            root.removeAttribute('aria-activedescendant');
    }

    // Compatibility mouse events also precede the focus caused by a touch or pen tap.
    private readonly onPointerPress = (): void => {
        this.pointerEntry = true;
    };

    /** Any press inside the grid, including its menus, makes pointer the input modality. */
    private readonly onModalityPress = (): void => {
        const options = this.options;
        if (!options) return;
        this.setPointerModality(true);
        this.modalityPressed = true;
        options.root.ownerDocument.addEventListener('mouseup', this.onModalityRelease, {
            capture: true,
            once: true,
        });
    };

    private readonly onModalityRelease = (): void => {
        this.modalityPressed = false;
    };

    /** A key other than a lone modifier returns visible focus to keyboard users. */
    private readonly onModalityKey = (event: KeyboardEvent): void => {
        if (MODIFIER_KEYS.has(event.key)) return;
        this.setPointerModality(false);
    };

    /**
     * The modality class is on the interaction root and on the grid's own UI root, so the footer
     * controls, which sit outside the interaction root, follow it too.
     */
    private setPointerModality(pointer: boolean): void {
        const options = this.options;
        if (!options) return;
        options.root.classList.toggle(POINTER_MODALITY, pointer);
        options.ownedUiRoot?.classList.toggle(POINTER_MODALITY, pointer);
    }

    private readonly onPointerRelease = (): void => {
        this.pointerEntry = false;
    };

    private readonly onFocus = (): void => {
        const options = this.options;
        if (!options) return;
        const pointer = this.pointerEntry;
        this.pointerEntry = false;
        // An entry without a press, such as Tab from outside, is keyboard focus. A handoff, such
        // as a menu returning focus after a click, keeps the current modality.
        if (!pointer && !this.explicitFocus) this.setPointerModality(false);
        if (!this.explicitFocus) {
            this.regionControl = undefined;
            this.pendingRegionControl = false;
            this.bodyControl = null;
            this.pendingBodyControl = false;
            this.control = null;
            this.pendingControl = false;
            this.pendingHeader = null;
            this.headerAnchor = null;
            options.onEntry(pointer);
        }
        options.requestFrame();
    };

    private readonly onBlur = (): void => {
        this.pointerEntry = false;
        this.clearDescendant();
        this.options?.requestFrame();
    };

    private element(target: EventTarget | null): HTMLElement | null {
        const ElementClass = this.options?.root.ownerDocument.defaultView?.HTMLElement;
        return ElementClass && target instanceof ElementClass ? target : null;
    }

    private readonly onFocusIn = (event: FocusEvent): void => {
        const options = this.options;
        // Focus that enters the grid's UI from outside without a press, such as Tab, is keyboard
        // focus; the modality key listener never saw that key.
        const owner = options?.ownedUiRoot ?? options?.root;
        if (
            owner &&
            !this.modalityPressed &&
            !this.explicitFocus &&
            !owner.contains(event.relatedTarget as Node | null)
        )
            this.setPointerModality(false);
        const body = this.element(event.target);
        if (
            options &&
            body &&
            body !== options.root &&
            body.closest('.grid-interaction-root') === options.root
        ) {
            const row = body.closest<HTMLElement>('.grid-row');
            const region = row?.dataset.pinnedRegion;
            const rank = Number(row?.dataset.pinnedRowIndex);
            const colId = body.closest<HTMLElement>('.grid-cell')?.dataset.columnId;
            if (
                (region === 'top' || region === 'bottom') &&
                Number.isSafeInteger(rank) &&
                rank >= 0 &&
                colId
            ) {
                const existing = options.getPosition();
                if (
                    existing?.kind === 'region' &&
                    options.getBoundTarget(existing)?.contains(body)
                ) {
                    this.regionControl = existing;
                    return;
                }
                if (!options.onRegionCellClick?.(region, rank, colId, false)) {
                    this.requestDomFocus();
                    return;
                }
                const position = options.getPosition();
                this.regionControl = position?.kind === 'region' ? position : undefined;
                return;
            }
        }
        if (
            options &&
            body &&
            isBodyControl(body) &&
            body.closest('.grid-interaction-root') === options.root
        ) {
            const colId = body.closest<HTMLElement>('.grid-cell')?.dataset.columnId;
            const index = Number(body.closest<HTMLElement>('.grid-row')?.dataset.rowIndex);
            if (colId && Number.isSafeInteger(index) && index >= 0) {
                const position = options.getPosition();
                this.bodyControl =
                    position?.kind === 'pivotResult'
                        ? position
                        : position?.kind === 'cell' && position.displayIndex === index
                          ? { ...position, colId }
                          : {
                                kind: 'cell',
                                displayIndex: index,
                                colId,
                                rowId: null,
                            };
            }
        }
        const target = this.element(event.target)?.closest<HTMLElement>('[data-header-control]');
        const colId = target?.closest<HTMLElement>('.grid-header-cell')?.dataset.columnId;
        if (options && target && colId && options.root.contains(target))
            this.control = {
                colId,
                key: target.dataset.headerControl!,
                previousColIds: options.getColumnOrder(),
            };
    };

    private readonly onFocusOut = (event: FocusEvent): void => {
        const options = this.options;
        const next = this.element(event.relatedTarget);
        if (options && next && !this.containsInteraction(next)) {
            this.regionControl = undefined;
            this.pendingRegionControl = false;
            this.bodyControl = null;
            this.pendingBodyControl = false;
            this.control = null;
            this.pendingControl = false;
            this.pendingHeader = null;
            this.headerAnchor = null;
        }
    };
}
