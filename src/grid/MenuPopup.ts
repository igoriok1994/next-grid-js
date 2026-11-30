import { getNextEnabledMenuIndex } from './ColumnMenuItems';
import type { MenuEntry } from './MenuItems.ts';

export interface MenuPopupClasses {
    readonly menu: string;
    readonly item: string;
    readonly separator: string;
}

export interface MenuAnchorRect {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
}

let menuSequence = 0;

/** A pooled button without an entry: hidden, disabled and not addressable. */
function resetButton(button: HTMLButtonElement): void {
    button.hidden = true;
    button.textContent = '';
    button.removeAttribute('data-menu-key');
    button.removeAttribute('data-menu-index');
    button.removeAttribute('aria-disabled');
    button.tabIndex = -1;
    button.disabled = true;
}

/**
 * The DOM of one grid menu: a `role="menu"` element with pooled item buttons and separators,
 * placement inside a root, and roving focus. Opening, closing and focus return belong to the
 * controller that owns it.
 */
export class MenuPopup<Operation extends string> {
    readonly element: HTMLElement;
    private readonly classes: MenuPopupClasses;
    private readonly buttons: HTMLButtonElement[] = [];
    private readonly separators: HTMLElement[] = [];
    /** The rendered element of each current entry, by entry index. */
    private elements: HTMLElement[] = [];
    private current: readonly MenuEntry<Operation>[] = [];

    constructor(document: Document, classes: MenuPopupClasses) {
        this.classes = classes;
        const element = document.createElement('div');
        element.className = classes.menu;
        element.id = `next-grid-menu-${++menuSequence}`;
        element.setAttribute('role', 'menu');
        element.hidden = true;
        this.element = element;
    }

    get entries(): readonly MenuEntry<Operation>[] {
        return this.current;
    }

    get isOpen(): boolean {
        return !this.element.hidden;
    }

    /** Renders `entries` and places the menu inside `rootRect`, next to `anchor`. */
    show(
        entries: readonly MenuEntry<Operation>[],
        rootRect: DOMRect,
        anchor: Readonly<MenuAnchorRect>,
        direction: 'ltr' | 'rtl',
    ): void {
        const menu = this.element;
        this.current = entries;
        this.render(entries);
        menu.style.maxHeight = `${Math.max(0, rootRect.height - 8)}px`;
        menu.hidden = false;
        const rect = menu.getBoundingClientRect();
        const x =
            direction === 'rtl'
                ? anchor.right - rootRect.left - rect.width
                : anchor.left - rootRect.left;
        const below = anchor.bottom - rootRect.top;
        const y =
            below + rect.height <= rootRect.height - 4
                ? below
                : Math.max(4, anchor.top - rootRect.top - rect.height);
        menu.style.left = `${Math.max(4, Math.min(x, rootRect.width - rect.width - 4))}px`;
        menu.style.top = `${Math.max(4, Math.min(y, rootRect.height - rect.height - 4))}px`;
    }

    hide(): void {
        this.current = [];
        this.element.hidden = true;
        this.element.removeAttribute('aria-label');
        for (const button of this.buttons) resetButton(button);
        for (const separator of this.separators) separator.hidden = true;
        this.elements = [];
    }

    contains(target: Node | null): boolean {
        return target !== null && this.element.contains(target);
    }

    /** The entry index of the item that contains `target`, if any. */
    indexOf(target: Element | null): number | undefined {
        const index = target?.closest<HTMLElement>('[data-menu-index]')?.dataset.menuIndex;
        return index === undefined || !this.element.contains(target) ? undefined : Number(index);
    }

    /** Moves focus for a navigation key. Returns false for other keys. */
    navigate(key: string, from: Element | null): boolean {
        const current = this.indexOf(from);
        const next = getNextEnabledMenuIndex(this.current, current ?? -1, key);
        if (next === null) return false;
        this.focusItem(next);
        return true;
    }

    /**
     * Focuses the first enabled item. A menu whose items are all disabled takes focus itself, so
     * Escape and Tab still reach it and close it.
     */
    focusFirst(): void {
        const index = getNextEnabledMenuIndex(this.current, -1, 'Home');
        if (index !== null) {
            this.focusItem(index);
            return;
        }
        this.element.tabIndex = -1;
        this.element.focus({ preventScroll: true });
    }

    destroy(): void {
        this.hide();
        this.element.remove();
        this.buttons.length = 0;
        this.separators.length = 0;
    }

    /** Shows entries in order, reusing pooled buttons and separators. Spare nodes stay hidden. */
    private render(entries: readonly MenuEntry<Operation>[]): void {
        const document = this.element.ownerDocument;
        let buttonCount = 0;
        let separatorCount = 0;
        this.elements = entries.map((entry, index) => {
            if (entry.kind === 'separator') {
                let separator = this.separators[separatorCount++];
                if (!separator) {
                    separator = document.createElement('div');
                    separator.className = this.classes.separator;
                    separator.setAttribute('role', 'separator');
                    this.separators.push(separator);
                }
                separator.hidden = false;
                return separator;
            }
            let button = this.buttons[buttonCount++];
            if (!button) {
                button = document.createElement('button');
                button.className = this.classes.item;
                button.type = 'button';
                button.setAttribute('role', 'menuitem');
                button.tabIndex = -1;
                this.buttons.push(button);
            }
            button.hidden = false;
            button.textContent = entry.name;
            button.disabled = entry.isDisabled;
            button.setAttribute('aria-disabled', String(entry.isDisabled));
            button.dataset.menuKey = entry.key;
            button.dataset.menuIndex = String(index);
            return button;
        });
        // Spare pooled nodes keep no entry, so an item left out of this list cannot run.
        const spareButtons = this.buttons.slice(buttonCount);
        const spareSeparators = this.separators.slice(separatorCount);
        for (const button of spareButtons) resetButton(button);
        for (const separator of spareSeparators) separator.hidden = true;
        this.element.replaceChildren(...this.elements, ...spareButtons, ...spareSeparators);
    }

    private focusItem(index: number | null): void {
        if (index === null) return;
        const button = this.elements[index];
        if (!button) return;
        for (const candidate of this.buttons) candidate.tabIndex = candidate === button ? 0 : -1;
        button.focus({ preventScroll: true });
        const menu = this.element;
        const top = button.offsetTop;
        const bottom = top + button.offsetHeight;
        if (top < menu.scrollTop) menu.scrollTop = top;
        else if (bottom > menu.scrollTop + menu.clientHeight)
            menu.scrollTop = bottom - menu.clientHeight;
    }
}
