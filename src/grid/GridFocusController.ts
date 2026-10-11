import type { FocusPosition } from '../types.ts';

export interface GridFocusControllerOptions {
    readonly root: HTMLElement;
    readonly ariaLabel?: string;
    readonly ariaLabelledBy?: string;
    readonly getPosition: () => Readonly<FocusPosition>;
    readonly getBoundTarget: (position: NonNullable<FocusPosition>) => HTMLElement | null;
    readonly onEntry: () => void;
    readonly requestFrame: () => void;
}

/** DOM ownership only; logical focus, visibility and scheduling belong to their existing owners. */
export class GridFocusController {
    private options: GridFocusControllerOptions | null;
    private explicitFocus = false;
    private revision = '';

    constructor(options: GridFocusControllerOptions) {
        this.options = options;
        options.root.tabIndex = 0;
        if (options.ariaLabelledBy)
            options.root.setAttribute('aria-labelledby', options.ariaLabelledBy);
        else options.root.setAttribute('aria-label', options.ariaLabel ?? 'Data grid');
        options.root.addEventListener('focus', this.onFocus);
        options.root.addEventListener('blur', this.onBlur);
    }

    ownsNavigationFocus(): boolean {
        return (
            this.options !== null &&
            this.options.root.ownerDocument.activeElement === this.options.root
        );
    }

    requestDomFocus(): void {
        const options = this.options;
        if (!options) return;
        this.explicitFocus = true;
        try {
            options.root.focus({ preventScroll: true });
        } finally {
            this.explicitFocus = false;
        }
        this.afterBind();
    }

    beforeBind(revision: string): void {
        const options = this.options;
        if (!options) return;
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
        options.root.removeEventListener('focus', this.onFocus);
        options.root.removeEventListener('blur', this.onBlur);
        options.root.removeAttribute('tabindex');
        options.root.removeAttribute('aria-label');
        options.root.removeAttribute('aria-labelledby');
        this.options = null;
        this.revision = '';
    }

    private getTarget(): HTMLElement | null {
        const options = this.options;
        if (!options || !this.ownsNavigationFocus()) return null;
        const position = options.getPosition();
        if (!position) return null;
        const target = options.getBoundTarget(position);
        return target?.id && target.isConnected && options.root.contains(target) ? target : null;
    }

    private clearDescendant(): void {
        const root = this.options?.root;
        if (root?.hasAttribute('aria-activedescendant'))
            root.removeAttribute('aria-activedescendant');
    }

    private readonly onFocus = (): void => {
        const options = this.options;
        if (!options) return;
        if (!this.explicitFocus) options.onEntry();
        options.requestFrame();
    };

    private readonly onBlur = (): void => {
        this.clearDescendant();
        this.options?.requestFrame();
    };
}
