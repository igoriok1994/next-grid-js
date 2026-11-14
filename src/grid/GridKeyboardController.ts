import {
    navigateGrid,
    type NavigationContext,
    type NavigationKey,
    type NavigationTarget,
} from '../model/GridNavigation.ts';
import { CellEligibilityError } from '../model/SelectionModel.ts';

interface KeyboardOptions {
    readonly root: HTMLElement;
    readonly getPosition: () => Readonly<NavigationTarget>;
    readonly getContext: () => Readonly<NavigationContext>;
    readonly getRangeContext?: () => Readonly<NavigationContext>;
    readonly onNavigate: (target: Readonly<NavigationTarget>, extend: boolean) => boolean;
    readonly onControlKey: (event: KeyboardEvent) => boolean;
    readonly onHierarchyKey?: (
        event: KeyboardEvent,
        position: Readonly<NavigationTarget>,
    ) => boolean;
    readonly onHeaderSort: (colId: string, additive: boolean) => boolean;
    readonly onHeaderMenu: (colId: string) => boolean;
    readonly onSelectionKey?: (
        event: KeyboardEvent,
        position: Readonly<NavigationTarget>,
    ) => boolean;
}

const navigationKeys: ReadonlySet<string> = new Set([
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End',
    'PageUp',
    'PageDown',
]);

export function shouldIgnoreGridKey(event: KeyboardEvent): boolean {
    // IME boundary keydowns can have isComposing=false; retain the legacy 229 fallback.
    return (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        Boolean(
            (event.target as Element | null)?.closest?.(
                'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
            ),
        )
    );
}

/** One root arbiter; native controls keep their existing command owners. */
export class GridKeyboardController {
    private options: KeyboardOptions | null;

    constructor(options: KeyboardOptions) {
        this.options = options;
        options.root.addEventListener('keydown', this.onKey, true);
    }

    destroy(): void {
        this.options?.root.removeEventListener('keydown', this.onKey, true);
        this.options = null;
    }

    private readonly onKey = (event: KeyboardEvent): void => {
        try {
            this.handleKey(event);
        } catch (error) {
            if (!(error instanceof CellEligibilityError)) throw error;
            event.preventDefault();
        }
    };

    private handleKey(event: KeyboardEvent): void {
        const options = this.options;
        // Keep the same IME boundary guard before dispatching native-control commands.
        if (!options || event.defaultPrevented || event.isComposing || event.keyCode === 229)
            return;
        const owner = (event.target as Element | null)?.closest?.('.grid-interaction-root');
        if (owner && owner !== options.root) return;
        if (
            options.onHierarchyKey &&
            event.target === options.root &&
            options.root.ownerDocument.activeElement === options.root &&
            !event.shiftKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !shouldIgnoreGridKey(event) &&
            options.onHierarchyKey(event, options.getPosition())
        ) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (options.onControlKey(event)) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (shouldIgnoreGridKey(event)) return;
        // Root focus is the navigation mode. Menu, footer and editable keys belong to their controls.
        if (
            event.target !== options.root ||
            options.root.ownerDocument.activeElement !== options.root
        )
            return;
        const position = options.getPosition();
        if (position?.kind === 'region' && event.shiftKey && navigationKeys.has(event.key)) {
            event.preventDefault();
            return;
        }
        const modified = event.ctrlKey || event.metaKey;
        let handled = options.onSelectionKey?.(event, position) ?? false;
        if (!handled && position?.kind === 'header' && !modified) {
            if (
                (event.altKey && event.key === 'ArrowDown' && !event.shiftKey) ||
                (!event.altKey && event.shiftKey && event.key === 'F10')
            )
                handled = options.onHeaderMenu(position.colId);
            else if (!event.altKey && (event.key === 'Enter' || event.key === ' '))
                handled = options.onHeaderSort(position.colId, event.shiftKey);
        }
        if (
            !handled &&
            !event.altKey &&
            navigationKeys.has(event.key) &&
            (!modified || event.key === 'Home' || event.key === 'End')
        ) {
            const rangeContext =
                event.shiftKey && position?.kind === 'cell'
                    ? options.getRangeContext?.()
                    : undefined;
            let target = navigateGrid(
                position,
                event.key as NavigationKey,
                rangeContext && position && rangeContext.colIds.includes(position.colId)
                    ? rangeContext
                    : options.getContext(),
                modified,
            );
            if (rangeContext && target?.kind === 'header' && position?.kind === 'cell')
                target = { kind: 'cell', displayIndex: 0, colId: target.colId };
            handled =
                event.shiftKey && target?.kind === 'region'
                    ? true
                    : options.onNavigate(
                          target,
                          Boolean(
                              rangeContext &&
                              target?.kind === 'cell' &&
                              rangeContext.colIds.includes(target.colId),
                          ),
                      );
            // Rejected range navigation must not become native text/page selection.
            if (rangeContext && target?.kind === 'cell') handled = true;
        }
        if (handled) event.preventDefault();
    }
}
