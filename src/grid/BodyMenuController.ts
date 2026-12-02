import { assertSynchronousMenuResult } from './ColumnMenuItems';
import { shouldIgnoreGridKey } from './GridKeyboardController.ts';
import { MAX_MENU_ITEMS, type MenuEntry } from './MenuItems.ts';
import { MenuPopup, type MenuAnchorRect } from './MenuPopup.ts';
import type { BodyMenuTarget } from '../types';

export type BodyMenuEntry = MenuEntry<'bodyMenuAction'>;

interface BodyMenuControllerOptions {
    /** The grid's texts. */
    readonly text: import('../locale/GridText.ts').GridText;
    /** Holds the popup and bounds its placement. */
    readonly container: HTMLElement;
    /** The navigation root of this grid; nested grids have their own. */
    readonly root: HTMLElement;
    /** Whether any item can exist, so a press that cannot open a menu keeps native behavior. */
    readonly hasItems: () => boolean;
    /** The target a click on `row`/`cell` would focus, without focusing it. */
    readonly resolvePointerTarget: (
        row: HTMLElement,
        cell: HTMLElement | null,
    ) => Readonly<BodyMenuTarget> | null;
    /** The current logical focus, when it is a body target. */
    readonly getKeyboardTarget: () => Readonly<BodyMenuTarget> | null;
    /** The rendered element of a target, or null when it is outside the viewport. */
    readonly getTargetElement: (target: Readonly<BodyMenuTarget>) => HTMLElement | null;
    /** Scrolls the logical focus into view; the next frame then opens a keyboard menu. */
    readonly revealKeyboardTarget: () => void;
    readonly getItems: (
        target: Readonly<BodyMenuTarget>,
        isInSelection: boolean,
    ) => readonly BodyMenuEntry[];
    readonly getDirection: () => 'ltr' | 'rtl';
    readonly requestFrame: () => void;
    /** Returns DOM focus without a new grid entry, so nothing scrolls into view. */
    readonly returnFocus: (element: HTMLElement) => void;
    readonly onError: (
        operation: 'bodyMenuProvider' | 'bodyMenuAction',
        target: Readonly<BodyMenuTarget>,
        cause: unknown,
    ) => void;
}

interface OpenMenu {
    readonly target: Readonly<BodyMenuTarget>;
    readonly key: string;
    /** The element the menu belongs to: a cell, or the row of a row target. */
    readonly element: HTMLElement;
    /** Pointer menus re-resolve their target from these elements before an item runs. */
    readonly pointer: Readonly<{ row: HTMLElement; cell: HTMLElement | null }> | null;
    readonly isInSelection: boolean;
}

const EDITABLE =
    'input, textarea, select, a[href], .grid-editor, [contenteditable]:not([contenteditable="false"])';

function targetKey(target: Readonly<BodyMenuTarget>): string {
    return JSON.stringify(target);
}

/**
 * The menu of cells and rows. A right-click or Shift+F10/ContextMenu opens it; logical focus and
 * selection never change. The open menu holds DOM focus; closing returns it to the element that
 * had it before. The menu closes when its target recycles, scrolls or changes, without revealing
 * the old target.
 */
export class BodyMenuController {
    private options: BodyMenuControllerOptions | null;
    private popup: MenuPopup<'bodyMenuAction'> | null;
    private current: OpenMenu | null = null;
    private returnElement: HTMLElement | null = null;
    private pendingKeyboard = false;
    private pendingReturn = false;
    private busy = false;

    constructor(options: BodyMenuControllerOptions) {
        this.options = options;
        this.popup = new MenuPopup(options.container.ownerDocument, {
            menu: 'grid-body-menu',
            item: 'grid-body-menu-item',
            separator: 'grid-body-menu-separator',
        });
        const menu = this.popup.element;
        options.container.appendChild(menu);
        options.root.addEventListener('mousedown', this.onMouseDown);
        options.root.addEventListener('contextmenu', this.onContextMenu);
        options.root.addEventListener('keydown', this.onRootKey);
        menu.addEventListener('keydown', this.onMenuKey);
        menu.addEventListener('click', this.onMenuClick);
        menu.addEventListener('contextmenu', this.onMenuContextMenu);
    }

    get isOpen(): boolean {
        return this.current !== null;
    }

    ownsTarget(target: Node): boolean {
        return this.popup?.contains(target) ?? false;
    }

    /** Closes for scroll, resize or presentation work. Focus returns in the next frame. */
    cancel(requestFrame = true): void {
        const options = this.options;
        if (!options || !this.current) return;
        const ownsFocus = this.popup?.contains(options.container.ownerDocument.activeElement);
        this.close(false);
        if (ownsFocus) {
            this.pendingReturn = true;
            if (requestFrame) options.requestFrame();
        } else this.returnElement = null;
    }

    afterRender(): void {
        const options = this.options;
        if (!options) return;
        if (this.current && !this.isCurrent(this.current)) this.cancel(false);
        if (this.pendingReturn) {
            this.pendingReturn = false;
            this.restoreFocus();
        }
        if (this.pendingKeyboard) {
            this.pendingKeyboard = false;
            this.openForKeyboard(false);
        }
    }

    destroy(): void {
        const options = this.options;
        if (!options) return;
        this.close(false);
        options.root.removeEventListener('mousedown', this.onMouseDown);
        options.root.removeEventListener('contextmenu', this.onContextMenu);
        options.root.removeEventListener('keydown', this.onRootKey);
        const menu = this.popup?.element;
        menu?.removeEventListener('keydown', this.onMenuKey);
        menu?.removeEventListener('click', this.onMenuClick);
        menu?.removeEventListener('contextmenu', this.onMenuContextMenu);
        this.popup?.destroy();
        this.popup = null;
        this.returnElement = null;
        this.options = null;
    }

    private open(menu: OpenMenu, anchor: Readonly<MenuAnchorRect>): boolean {
        const options = this.options;
        const popup = this.popup;
        if (!options || !popup || this.busy) return false;
        this.close(false);
        this.busy = true;
        try {
            const rootRect = options.container.getBoundingClientRect();
            if (rootRect.width <= 0 || rootRect.height <= 0) return false;
            const entries = options.getItems(menu.target, menu.isInSelection);
            if (entries.length > MAX_MENU_ITEMS)
                throw new Error('Body menu item capacity exceeded');
            if (entries.length === 0) return false;
            this.current = menu;
            // The outline shows what the items act on, so a menu whose items all ignore the
            // target, such as exports of the whole grid, does not draw it.
            if (
                !menu.isInSelection &&
                entries.some((entry) => entry.kind === 'item' && !entry.ignoresTarget)
            )
                menu.element.classList.add('grid-menu-target');
            popup.show(entries, rootRect, anchor, options.getDirection());
            // Hiding the popup clears its label, so each opening sets it again.
            popup.element.setAttribute('aria-label', options.text.get('ariaCellActions'));
            options.container.ownerDocument.addEventListener(
                'pointerdown',
                this.onOutsidePointer,
                true,
            );
            popup.focusFirst();
            return true;
        } catch (cause) {
            this.close(false);
            options.onError('bodyMenuProvider', menu.target, cause);
            return false;
        } finally {
            this.busy = false;
        }
    }

    private close(returnFocus: boolean): void {
        const options = this.options;
        const current = this.current;
        this.current = null;
        current?.element.classList.remove('grid-menu-target');
        this.popup?.hide();
        options?.container.ownerDocument.removeEventListener(
            'pointerdown',
            this.onOutsidePointer,
            true,
        );
        if (returnFocus) this.restoreFocus();
    }

    private restoreFocus(): void {
        const options = this.options;
        const element = this.returnElement;
        this.returnElement = null;
        if (!options || !element?.isConnected) return;
        const active = options.container.ownerDocument.activeElement;
        // Only move focus that is still unclaimed or inside this grid.
        if (
            active &&
            active !== options.container.ownerDocument.body &&
            !options.container.contains(active)
        )
            return;
        options.returnFocus(element);
    }

    /** Whether the target of an open menu is still the same rendered row or cell. */
    private isCurrent(menu: OpenMenu): boolean {
        const options = this.options;
        if (!options || !menu.element.isConnected || menu.element.closest('[hidden]')) return false;
        if (menu.pointer) {
            const target = options.resolvePointerTarget(menu.pointer.row, menu.pointer.cell);
            return target !== null && targetKey(target) === menu.key;
        }
        return options.getTargetElement(menu.target) === menu.element;
    }

    private activate(index: number): void {
        const options = this.options;
        const current = this.current;
        const entry = this.popup?.entries[index];
        if (!options || !current || !entry || entry.kind !== 'item' || entry.isDisabled) return;
        if (this.busy) return;
        if (!this.isCurrent(current)) {
            this.cancel();
            return;
        }
        this.busy = true;
        this.close(false);
        try {
            assertSynchronousMenuResult(entry.run());
        } catch (cause) {
            options.onError(entry.operation, current.target, cause);
        } finally {
            this.busy = false;
            if (this.options) this.restoreFocus();
        }
    }

    private activeElement(): HTMLElement | null {
        const options = this.options;
        if (!options) return null;
        const document = options.container.ownerDocument;
        const active = document.activeElement;
        const HTMLElementClass = document.defaultView?.HTMLElement;
        return HTMLElementClass &&
            active instanceof HTMLElementClass &&
            active !== document.body &&
            !this.popup?.contains(active)
            ? active
            : null;
    }

    private pointerTarget(
        event: Event,
    ): Readonly<{ row: HTMLElement; cell: HTMLElement | null }> | null {
        const options = this.options;
        const ElementClass = options?.root.ownerDocument.defaultView?.Element;
        if (!options || !ElementClass || !(event.target instanceof ElementClass)) return null;
        const target = event.target;
        // Editors and links keep the native menu.
        if (target.closest(EDITABLE)) return null;
        const cell = target.closest<HTMLElement>('.grid-cell');
        const row = (cell ?? target).closest<HTMLElement>('.grid-row');
        // A nested grid owns its own rows.
        if (!row || !options.root.contains(row)) return null;
        if (row.closest('.grid-interaction-root') !== options.root) return null;
        // Content the application renders in this grid's full-width and detail rows keeps the
        // native menu. A nested grid inside such content was matched by its own rows above.
        const shell = target.closest('.grid-row-content-shell');
        if (shell && row.contains(shell)) return null;
        return { row, cell };
    }

    private isInSelection(element: HTMLElement): boolean {
        return (
            element.classList.contains('grid-cell-selected') ||
            element.closest('.grid-row')?.classList.contains('grid-row-selected') === true
        );
    }

    /** Opens at the logical focus. When it is outside the viewport, the next frame opens it. */
    private openForKeyboard(reveal: boolean): boolean {
        const options = this.options;
        if (!options) return false;
        const target = options.getKeyboardTarget();
        if (!target) return false;
        const element = options.getTargetElement(target);
        if (!element) {
            if (!reveal) return false;
            this.returnElement = this.activeElement();
            this.pendingKeyboard = true;
            options.revealKeyboardTarget();
            options.requestFrame();
            return true;
        }
        const previous = this.returnElement ?? this.activeElement();
        const rect = element.getBoundingClientRect();
        const anchor =
            options.getDirection() === 'rtl'
                ? { left: rect.right, right: rect.right, top: rect.bottom, bottom: rect.bottom }
                : { left: rect.left, right: rect.left, top: rect.bottom, bottom: rect.bottom };
        const opened = this.open(
            {
                target,
                key: targetKey(target),
                element,
                pointer: null,
                isInSelection: this.isInSelection(element),
            },
            anchor,
        );
        this.returnElement = opened ? previous : null;
        return opened;
    }

    /**
     * A secondary press on a body target must not move focus: the menu keeps the logical focus,
     * and the browser would otherwise focus the root and briefly paint it.
     */
    private readonly onMouseDown = (event: MouseEvent): void => {
        if (event.button !== 2 || !this.options?.hasItems()) return;
        const pointer = this.pointerTarget(event);
        if (pointer && this.options.resolvePointerTarget(pointer.row, pointer.cell))
            event.preventDefault();
    };

    private readonly onContextMenu = (event: MouseEvent): void => {
        const options = this.options;
        if (!options || event.defaultPrevented) return;
        // A keyboard-generated event targets the focused root itself.
        if (event.target === options.root) {
            if (this.pendingKeyboard || this.current || this.openForKeyboard(true))
                event.preventDefault();
            return;
        }
        if (!options.hasItems()) return;
        const pointer = this.pointerTarget(event);
        if (!pointer) return;
        const target = options.resolvePointerTarget(pointer.row, pointer.cell);
        if (!target) return;
        // A right-click while the menu is open keeps the element from before the first open.
        const previous = this.activeElement() ?? this.returnElement;
        const element = pointer.cell ?? pointer.row;
        const opened = this.open(
            {
                target,
                key: targetKey(target),
                element,
                pointer,
                isInSelection: this.isInSelection(element),
            },
            {
                left: event.clientX,
                right: event.clientX,
                top: event.clientY,
                bottom: event.clientY,
            },
        );
        if (opened) {
            this.returnElement = previous;
            event.preventDefault();
        }
    };

    private readonly onRootKey = (event: KeyboardEvent): void => {
        const options = this.options;
        if (!options || event.target !== options.root || shouldIgnoreGridKey(event)) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const isMenuKey =
            (event.key === 'F10' && event.shiftKey) ||
            (event.key === 'ContextMenu' && !event.shiftKey);
        if (!isMenuKey || !options.hasItems()) return;
        if (this.openForKeyboard(true)) event.preventDefault();
    };

    /** The open menu is the grid's own context menu, so the native one never covers it. */
    private readonly onMenuContextMenu = (event: MouseEvent): void => {
        event.preventDefault();
    };

    private readonly onMenuClick = (event: MouseEvent): void => {
        const ElementClass = this.options?.root.ownerDocument.defaultView?.Element;
        const target = ElementClass && event.target instanceof ElementClass ? event.target : null;
        const index = this.popup?.indexOf(target);
        if (index !== undefined) this.activate(index);
    };

    private readonly onMenuKey = (event: KeyboardEvent): void => {
        if (shouldIgnoreGridKey(event) || event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            this.close(true);
            return;
        }
        if (event.key === 'Tab') {
            // Focus goes back first, so Tab then moves on in normal order from there.
            this.close(true);
            return;
        }
        const ElementClass = this.options?.root.ownerDocument.defaultView?.Element;
        const target = ElementClass && event.target instanceof ElementClass ? event.target : null;
        if (this.popup?.navigate(event.key, target)) event.preventDefault();
    };

    private readonly onOutsidePointer = (event: PointerEvent): void => {
        const ElementClass = this.options?.root.ownerDocument.defaultView?.Element;
        const target = ElementClass && event.target instanceof ElementClass ? event.target : null;
        if (!target || this.popup?.contains(target)) return;
        // A secondary press reopens the menu at the new point and keeps the focus return; any
        // other outside press leaves focus where the user put it.
        if (event.button !== 2) this.returnElement = null;
        this.close(false);
    };
}
