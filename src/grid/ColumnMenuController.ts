import { assertSynchronousMenuResult } from './ColumnMenuItems';
import { shouldIgnoreGridKey } from './GridKeyboardController.ts';
import { MAX_MENU_ITEMS, type MenuEntry } from './MenuItems.ts';
import { MenuPopup } from './MenuPopup.ts';

export type ColumnMenuEntry = MenuEntry<'columnMenuCommand' | 'columnMenuAction'>;

interface MenuOptions {
    readonly root: HTMLElement;
    readonly header: HTMLElement;
    readonly getItems: (id: string) => readonly ColumnMenuEntry[];
    readonly getLayoutVersion: () => number;
    readonly isAnchorVisible: (id: string) => boolean;
    readonly getDirection: () => 'ltr' | 'rtl';
    readonly requestFrame: () => void;
    readonly onReturnFocus?: (id: string) => void;
    /** Returns focus to the element that had it before a pointer-opened menu. */
    readonly onReturnFocusTo?: (element: HTMLElement) => void;
    readonly onOpen?: (id: string) => void;
    readonly onError: (
        operation: 'columnMenuProvider' | 'columnMenuCommand' | 'columnMenuAction',
        id: string,
        cause: unknown,
    ) => void;
}

/** One popup, stable logical anchor, and no independent frame/scroll owner. */
export class ColumnMenuController {
    private options: MenuOptions | null;
    private popup: MenuPopup<'columnMenuCommand' | 'columnMenuAction'> | null;
    private anchorId: string | null = null;
    private pendingFocus: string | null = null;
    /**
     * The element that had DOM focus before a right-click opened the menu. Closing that menu
     * returns focus there instead of moving the logical focus to the header.
     */
    private returnElement: HTMLElement | null = null;
    private version = -1;
    private busy = false;

    constructor(options: MenuOptions) {
        this.options = options;
        this.popup = new MenuPopup(options.root.ownerDocument, {
            menu: 'grid-column-menu',
            item: 'grid-column-menu-item',
            separator: 'grid-column-menu-separator',
        });
        const menu = this.popup.element;
        options.root.appendChild(menu);
        options.header.addEventListener('click', this.onHeaderClick);
        options.header.addEventListener('keydown', this.onHeaderKey);
        options.header.addEventListener('mousedown', this.onHeaderMouseDown);
        options.header.addEventListener('contextmenu', this.onHeaderContextMenu);
        menu.addEventListener('keydown', this.onMenuKey);
        menu.addEventListener('contextmenu', this.onMenuContextMenu);
        menu.addEventListener('click', this.onMenuClick);
    }

    getId(): string {
        return this.popup?.element.id ?? '';
    }

    close(returnFocus = false): void {
        const id = this.anchorId;
        const options = this.options;
        if (!options || !this.popup) return;
        this.anchorId = null;
        this.pendingFocus = null;
        this.popup.hide();
        this.popup.element.removeAttribute('data-column-id');
        options.root.ownerDocument.removeEventListener('pointerdown', this.onOutsidePointer, true);
        const trigger = id ? this.findTrigger(id) : null;
        trigger?.setAttribute('aria-expanded', 'false');
        if (returnFocus && id) this.restoreFocus(id);
    }

    ownsTarget(target: Node): boolean {
        return this.popup?.contains(target) ?? false;
    }

    cancel(requestFrame = true): void {
        const options = this.options;
        const id = this.anchorId;
        if (!options || !id) return;
        const ownsFocus = this.popup?.contains(options.root.ownerDocument.activeElement);
        this.close();
        if (ownsFocus) {
            this.queueFocus(id);
            if (requestFrame) options.requestFrame();
        }
    }

    afterRender(): void {
        const options = this.options;
        if (!options) return;
        if (
            this.anchorId &&
            (this.version !== options.getLayoutVersion() ||
                !options.isAnchorVisible(this.anchorId) ||
                !this.findTrigger(this.anchorId))
        )
            this.cancel(false);
        if (this.pendingFocus) {
            const id = this.pendingFocus;
            this.pendingFocus = null;
            options.root.ownerDocument.removeEventListener(
                'pointerdown',
                this.onOutsidePointer,
                true,
            );
            const active = options.root.ownerDocument.activeElement;
            if (
                !active ||
                active === options.root.ownerDocument.body ||
                options.root.contains(active)
            )
                this.restoreFocus(id);
        }
    }

    destroy(): void {
        const options = this.options;
        if (!options) return;
        this.close();
        options.header.removeEventListener('click', this.onHeaderClick);
        options.header.removeEventListener('keydown', this.onHeaderKey);
        options.header.removeEventListener('mousedown', this.onHeaderMouseDown);
        options.header.removeEventListener('contextmenu', this.onHeaderContextMenu);
        const menu = this.popup?.element;
        menu?.removeEventListener('keydown', this.onMenuKey);
        menu?.removeEventListener('contextmenu', this.onMenuContextMenu);
        menu?.removeEventListener('click', this.onMenuClick);
        this.popup?.destroy();
        this.pendingFocus = null;
        this.returnElement = null;
        this.popup = null;
        this.options = null;
    }

    /**
     * Opens the menu of a column. Without `point` the menu is anchored to the column's trigger
     * and a second open of the same column closes it. With `point`, a pointer position in client
     * coordinates, it opens there and reopens an already open menu at the new position.
     */
    open(id: string, point?: Readonly<{ x: number; y: number }>): boolean {
        const options = this.options;
        const popup = this.popup;
        if (!options || !popup || this.busy || !options.isAnchorVisible(id)) return false;
        const trigger = this.findTrigger(id);
        if (!trigger) return false;
        if (this.anchorId === id && !point) {
            this.close(true);
            return true;
        }
        this.close();
        this.pendingFocus = null;
        this.returnElement = null;
        this.busy = true;
        try {
            const rootRect = options.root.getBoundingClientRect();
            const triggerRect = trigger.getBoundingClientRect();
            if (
                rootRect.width <= 0 ||
                rootRect.height <= 0 ||
                triggerRect.bottom <= rootRect.top ||
                triggerRect.top >= rootRect.bottom
            )
                return false;
            const anchorRect = point
                ? { left: point.x, right: point.x, top: point.y, bottom: point.y }
                : triggerRect;
            const entries = options.getItems(id);
            if (entries.length > MAX_MENU_ITEMS)
                throw new Error('Column menu item capacity exceeded');
            // An empty list means no menu; the trigger then opens nothing.
            if (entries.length === 0) return false;
            this.anchorId = id;
            options.onOpen?.(id);
            this.version = options.getLayoutVersion();
            const header = trigger.closest<HTMLElement>('.grid-header-cell');
            popup.element.dataset.columnId = id;
            popup.show(entries, rootRect, anchorRect, options.getDirection());
            popup.element.setAttribute(
                'aria-label',
                header?.querySelector('.grid-header-label')?.textContent ?? id,
            );
            trigger.setAttribute('aria-expanded', 'true');
            options.root.ownerDocument.addEventListener('pointerdown', this.onOutsidePointer, true);
            popup.focusFirst();
        } catch (cause) {
            this.close();
            options.onError('columnMenuProvider', id, cause);
        } finally {
            this.busy = false;
        }
        return this.anchorId === id;
    }

    private activate(index: number): void {
        const options = this.options;
        const id = this.anchorId;
        const entry = this.popup?.entries[index];
        if (!options || !id || !entry || entry.kind !== 'item' || entry.isDisabled || this.busy)
            return;
        if (this.version !== options.getLayoutVersion() || !options.isAnchorVisible(id)) {
            this.cancel();
            return;
        }
        const version = this.version;
        this.busy = true;
        this.close();
        try {
            assertSynchronousMenuResult(entry.run());
        } catch (cause) {
            options.onError(entry.operation, id, cause);
        } finally {
            this.busy = false;
            if (this.options) {
                const active = options.root.ownerDocument.activeElement;
                if (
                    !active ||
                    active === options.root.ownerDocument.body ||
                    options.root.contains(active)
                ) {
                    if (version !== options.getLayoutVersion()) {
                        this.queueFocus(id);
                        options.requestFrame();
                    } else this.restoreFocus(id);
                }
            }
        }
    }

    private findTrigger(id: string): HTMLButtonElement | null {
        if (!this.options) return null;
        return (
            Array.from(
                this.options.header.querySelectorAll<HTMLButtonElement>(
                    '.grid-column-menu-trigger',
                ),
            ).find(
                (button) =>
                    button.closest<HTMLElement>('.grid-header-cell')?.dataset.columnId === id,
            ) ?? null
        );
    }

    private restoreFocus(id: string): void {
        const options = this.options;
        if (!options) return;
        const returnElement = this.returnElement;
        this.returnElement = null;
        if (returnElement?.isConnected) {
            if (options.onReturnFocusTo) options.onReturnFocusTo(returnElement);
            else returnElement.focus({ preventScroll: true });
            return;
        }
        if (options.onReturnFocus) {
            options.onReturnFocus(id);
            return;
        }
        const original = options.isAnchorVisible(id) ? this.findTrigger(id) : null;
        const fallback =
            original ??
            Array.from(
                options.header.querySelectorAll<HTMLButtonElement>('.grid-column-menu-trigger'),
            ).find((button) => {
                const id = button.closest<HTMLElement>('.grid-header-cell')?.dataset.columnId;
                return id !== undefined && options.isAnchorVisible(id);
            });
        if (fallback) fallback.focus({ preventScroll: true });
        else {
            options.root.tabIndex = -1;
            options.root.focus({ preventScroll: true });
        }
    }

    private queueFocus(id: string): void {
        this.pendingFocus = id;
        // Keep outside intent observable until the existing frame resolves this handoff.
        this.options?.root.ownerDocument.addEventListener(
            'pointerdown',
            this.onOutsidePointer,
            true,
        );
    }

    private target(event: Event): Element | null {
        const ElementClass = this.options?.root.ownerDocument.defaultView?.Element;
        return ElementClass && event.target instanceof ElementClass ? event.target : null;
    }
    private readonly onHeaderClick = (event: MouseEvent): void => {
        const trigger = this.target(event)?.closest('.grid-column-menu-trigger');
        const id = trigger?.closest<HTMLElement>('.grid-header-cell')?.dataset.columnId;
        if (!event.defaultPrevented && id && this.options?.header.contains(trigger ?? null))
            this.open(id);
    };
    private readonly onHeaderKey = (event: KeyboardEvent): void => {
        if (shouldIgnoreGridKey(event) || event.ctrlKey || event.metaKey) return;
        if (
            !(
                (event.key === 'ArrowDown' && event.altKey && !event.shiftKey) ||
                (event.key === 'F10' && event.shiftKey && !event.altKey) ||
                (event.key === 'ContextMenu' && !event.shiftKey && !event.altKey)
            )
        )
            return;
        const id = this.target(event)?.closest<HTMLElement>('.grid-header-cell')?.dataset.columnId;
        if (id) {
            event.preventDefault();
            this.open(id);
        }
    };
    /**
     * Right-click on an actionable leaf header opens its menu at the pointer. The native menu is
     * replaced only when a grid menu opens, so editable controls, group headers, a disabled menu
     * and an empty item list keep it.
     */
    private readonly onHeaderContextMenu = (event: MouseEvent): void => {
        const options = this.options;
        const id = event.defaultPrevented ? null : this.menuHeaderId(event);
        if (!options || !id) return;
        const rootRect = options.root.getBoundingClientRect();
        // A keyboard-generated event carries no useful pointer position; anchor to the trigger.
        const fromPointer =
            event.clientX > rootRect.left &&
            event.clientX < rootRect.right &&
            event.clientY > rootRect.top &&
            event.clientY < rootRect.bottom;
        const active = options.root.ownerDocument.activeElement;
        const previous =
            active instanceof
                (options.root.ownerDocument.defaultView?.HTMLElement ?? HTMLElement) &&
            active !== options.root.ownerDocument.body &&
            !this.popup?.contains(active)
                ? active
                : null;
        // A right-click while the menu is open keeps the element from before the first open.
        const kept = this.returnElement;
        if (this.open(id, fromPointer ? { x: event.clientX, y: event.clientY } : undefined)) {
            this.returnElement = previous ?? kept;
            event.preventDefault();
        }
    };
    /** The column id of an actionable leaf header under the event target, if any. */
    private menuHeaderId(event: Event): string | null {
        const options = this.options;
        const target = this.target(event);
        if (!options || !target) return null;
        if (
            target.closest(
                'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
            )
        )
            return null;
        const cell = target.closest<HTMLElement>('.grid-header-cell');
        const id = cell?.dataset.columnId;
        return id && options.header.contains(cell) && this.findTrigger(id) ? id : null;
    }
    /**
     * A secondary press on a menu header must not move focus. Otherwise the browser focuses the
     * grid root first, which briefly paints the logical cell focus before the menu takes focus.
     */
    private readonly onHeaderMouseDown = (event: MouseEvent): void => {
        if (event.button === 2 && this.menuHeaderId(event)) event.preventDefault();
    };
    /** The open menu is the grid's own context menu, so the native one never covers it. */
    private readonly onMenuContextMenu = (event: MouseEvent): void => {
        event.preventDefault();
    };
    private readonly onMenuClick = (event: MouseEvent): void => {
        const index = this.popup?.indexOf(this.target(event));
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
            this.close(true);
            return;
        }
        if (this.popup?.navigate(event.key, this.target(event))) event.preventDefault();
    };
    private readonly onOutsidePointer = (event: PointerEvent): void => {
        const target = this.target(event);
        if (
            !target ||
            this.popup?.contains(target) ||
            (this.options?.header.contains(target) && target.closest('.grid-column-menu-trigger'))
        )
            return;
        // A secondary press on a header reopens the menu and keeps its focus return; any other
        // outside press leaves focus to the user.
        if (!(event.button === 2 && this.options?.header.contains(target)))
            this.returnElement = null;
        this.close();
    };
}
