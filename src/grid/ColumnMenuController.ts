import { assertSynchronousMenuResult, getNextEnabledMenuIndex } from './ColumnMenuItems';
import { shouldIgnoreGridKey } from './GridKeyboardController.ts';

export interface ColumnMenuEntry {
    readonly key: string;
    readonly name: string;
    readonly isDisabled: boolean;
    readonly operation: 'columnMenuCommand' | 'columnMenuAction';
    readonly run: () => unknown;
}

interface MenuOptions {
    readonly root: HTMLElement;
    readonly header: HTMLElement;
    readonly getItems: (id: string) => readonly ColumnMenuEntry[];
    readonly getLayoutVersion: () => number;
    readonly isAnchorVisible: (id: string) => boolean;
    readonly getDirection: () => 'ltr' | 'rtl';
    readonly requestFrame: () => void;
    readonly onReturnFocus?: (id: string) => void;
    readonly onOpen?: (id: string) => void;
    readonly onError: (
        operation: 'columnMenuProvider' | 'columnMenuCommand' | 'columnMenuAction',
        id: string,
        cause: unknown,
    ) => void;
}
let menuSequence = 0;

/** One popup, stable logical anchor, and no independent frame/scroll owner. */
export class ColumnMenuController {
    private options: MenuOptions | null;
    private menu: HTMLElement | null;
    private readonly buttons: HTMLButtonElement[] = [];
    private entries: readonly ColumnMenuEntry[] = [];
    private anchorId: string | null = null;
    private pendingFocus: string | null = null;
    private version = -1;
    private busy = false;

    constructor(options: MenuOptions) {
        this.options = options;
        const menu = options.root.ownerDocument.createElement('div');
        menu.className = 'grid-column-menu';
        menu.id = `next-grid-menu-${++menuSequence}`;
        menu.setAttribute('role', 'menu');
        menu.hidden = true;
        this.menu = menu;
        options.root.appendChild(menu);
        options.header.addEventListener('click', this.onHeaderClick);
        options.header.addEventListener('keydown', this.onHeaderKey);
        menu.addEventListener('keydown', this.onMenuKey);
        menu.addEventListener('click', this.onMenuClick);
    }

    getId(): string {
        return this.menu?.id ?? '';
    }

    close(returnFocus = false): void {
        const id = this.anchorId;
        const options = this.options;
        if (!options || !this.menu) return;
        this.anchorId = null;
        this.pendingFocus = null;
        this.entries = [];
        this.menu.hidden = true;
        this.menu.removeAttribute('aria-label');
        this.menu.removeAttribute('data-column-id');
        options.root.ownerDocument.removeEventListener('pointerdown', this.onOutsidePointer, true);
        const trigger = id ? this.findTrigger(id) : null;
        trigger?.setAttribute('aria-expanded', 'false');
        for (const button of this.buttons) {
            button.hidden = true;
            button.textContent = '';
            button.removeAttribute('data-menu-key');
            button.removeAttribute('aria-disabled');
            button.tabIndex = -1;
            button.disabled = true;
        }
        if (returnFocus && id) this.restoreFocus(id);
    }

    ownsTarget(target: Node): boolean {
        return this.menu?.contains(target) ?? false;
    }

    cancel(requestFrame = true): void {
        const options = this.options;
        const id = this.anchorId;
        if (!options || !id) return;
        const ownsFocus = this.menu?.contains(options.root.ownerDocument.activeElement);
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
        this.menu?.removeEventListener('keydown', this.onMenuKey);
        this.menu?.removeEventListener('click', this.onMenuClick);
        this.menu?.remove();
        this.pendingFocus = null;
        this.buttons.length = 0;
        this.menu = null;
        this.options = null;
    }

    open(id: string): boolean {
        const options = this.options;
        const menu = this.menu;
        if (!options || !menu || this.busy || !options.isAnchorVisible(id)) return false;
        const trigger = this.findTrigger(id);
        if (!trigger) return false;
        if (this.anchorId === id) {
            this.close(true);
            return true;
        }
        this.close();
        this.pendingFocus = null;
        this.busy = true;
        try {
            const rootRect = options.root.getBoundingClientRect();
            const anchorRect = trigger.getBoundingClientRect();
            if (
                rootRect.width <= 0 ||
                rootRect.height <= 0 ||
                anchorRect.bottom <= rootRect.top ||
                anchorRect.top >= rootRect.bottom
            )
                return false;
            const entries = options.getItems(id);
            if (entries.length > 43) throw new Error('Column menu item capacity exceeded');
            this.entries = entries;
            this.anchorId = id;
            options.onOpen?.(id);
            this.version = options.getLayoutVersion();
            const header = trigger.closest<HTMLElement>('.grid-header-cell');
            menu.setAttribute(
                'aria-label',
                header?.querySelector('.grid-header-label')?.textContent ?? id,
            );
            menu.dataset.columnId = id;
            while (this.buttons.length < entries.length) {
                const button = options.root.ownerDocument.createElement('button');
                button.className = 'grid-column-menu-item';
                button.type = 'button';
                button.setAttribute('role', 'menuitem');
                button.tabIndex = -1;
                button.dataset.menuIndex = String(this.buttons.length);
                this.buttons.push(button);
                menu.appendChild(button);
            }
            entries.forEach((entry, index) => {
                const button = this.buttons[index];
                button.hidden = false;
                button.textContent = entry.name;
                button.disabled = entry.isDisabled;
                button.setAttribute('aria-disabled', String(entry.isDisabled));
                button.dataset.menuKey = entry.key;
            });
            menu.style.maxHeight = `${Math.max(0, rootRect.height - 8)}px`;
            menu.hidden = false;
            const rect = menu.getBoundingClientRect();
            const x =
                options.getDirection() === 'rtl'
                    ? anchorRect.right - rootRect.left - rect.width
                    : anchorRect.left - rootRect.left;
            const below = anchorRect.bottom - rootRect.top;
            const y =
                below + rect.height <= rootRect.height - 4
                    ? below
                    : Math.max(4, anchorRect.top - rootRect.top - rect.height);
            menu.style.left = `${Math.max(4, Math.min(x, rootRect.width - rect.width - 4))}px`;
            menu.style.top = `${Math.max(4, Math.min(y, rootRect.height - rect.height - 4))}px`;
            trigger.setAttribute('aria-expanded', 'true');
            options.root.ownerDocument.addEventListener('pointerdown', this.onOutsidePointer, true);
            this.focusItem(getNextEnabledMenuIndex(entries, -1, 'Home'));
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
        const entry = this.entries[index];
        if (!options || !id || !entry || entry.isDisabled || this.busy) return;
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

    private focusItem(index: number | null): void {
        if (index === null || !this.menu) return;
        this.buttons.forEach((button, candidate) => {
            button.tabIndex = candidate === index ? 0 : -1;
        });
        const button = this.buttons[index];
        button.focus({ preventScroll: true });
        const top = button.offsetTop;
        const bottom = top + button.offsetHeight;
        if (top < this.menu.scrollTop) this.menu.scrollTop = top;
        else if (bottom > this.menu.scrollTop + this.menu.clientHeight)
            this.menu.scrollTop = bottom - this.menu.clientHeight;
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
                (event.key === 'F10' && event.shiftKey && !event.altKey)
            )
        )
            return;
        const id = this.target(event)?.closest<HTMLElement>('.grid-header-cell')?.dataset.columnId;
        if (id) {
            event.preventDefault();
            this.open(id);
        }
    };
    private readonly onMenuClick = (event: MouseEvent): void => {
        const index =
            this.target(event)?.closest<HTMLElement>('[data-menu-index]')?.dataset.menuIndex;
        if (index !== undefined) this.activate(Number(index));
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
        const current =
            this.target(event)?.closest<HTMLElement>('[data-menu-index]')?.dataset.menuIndex;
        const next = getNextEnabledMenuIndex(
            this.entries,
            current === undefined ? -1 : Number(current),
            event.key,
        );
        if (next !== null) {
            event.preventDefault();
            this.focusItem(next);
        }
    };
    private readonly onOutsidePointer = (event: PointerEvent): void => {
        const target = this.target(event);
        if (
            !target ||
            this.menu?.contains(target) ||
            (this.options?.header.contains(target) && target.closest('.grid-column-menu-trigger'))
        )
            return;
        this.close();
    };
}
