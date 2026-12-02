import { DEFAULT_GRID_TEXT, type GridText } from '../../locale/GridText.ts';
import { localizeReason } from '../../locale/reasons.ts';
/** A completed clipboard operation, from the keyboard or the body menu. */
export type ClipboardFeedback =
    | {
          readonly kind: 'copy' | 'cut' | 'paste';
          /** Body cells to highlight; pinned and pivot copies only announce. */
          readonly cells: readonly Readonly<{ displayIndex: number; colId: string }>[];
          readonly count: number;
      }
    | { readonly kind: 'rejected'; readonly message: string }
    | { readonly kind: 'stale' }
    | { readonly kind: 'readBlocked' }
    | { readonly kind: 'writeBlocked' };

interface Options {
    /** Holds the status element; the grid places popups here too. */
    readonly container: HTMLElement;
    /** The navigation root of this grid; nested grids have their own. */
    readonly root: HTMLElement;
    /** A stable key of the row shown at a display index, so recycled rows never inherit it. */
    readonly getRowKey: (displayIndex: number) => string | undefined;
    readonly requestFrame: () => void;
    /** The grid's texts for the announcements; English when omitted. */
    readonly text?: GridText;
}

/** How long cells keep the copy or paste class. The CSS animation fits inside it. */
export const CLIPBOARD_FEEDBACK_MS = 800;
/** How long the visible hint for a blocked clipboard read stays. */
export const CLIPBOARD_HINT_MS = 4000;

const CLASSES = { copy: 'grid-cell-copied', cut: 'grid-cell-copied', paste: 'grid-cell-pasted' };

interface Active {
    readonly className: string;
    readonly keys: ReadonlySet<string>;
}

function cellKey(rowKey: string, colId: string): string {
    return `${rowKey}\u0000${colId}`;
}

/**
 * Short feedback after a copy or paste: a class on the affected cells and a polite announcement.
 * Cells are keyed by row identity and column, and every render repaints them, so a recycled row
 * loses the class and a row scrolled into view gains it. A blocked clipboard read also shows a
 * visible hint, because the user has to act. Reduced motion is handled in CSS.
 */
export class GridClipboardFeedback {
    private options: Options | null;
    private readonly status: HTMLElement;
    private active: Active | null = null;
    private readonly painted = new Set<HTMLElement>();
    private cellTimer: ReturnType<typeof setTimeout> | null = null;
    private hintTimer: ReturnType<typeof setTimeout> | null = null;
    private alternate = false;

    constructor(options: Options) {
        this.options = options;
        const status = options.container.ownerDocument.createElement('div');
        status.className = 'grid-clipboard-status';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        status.setAttribute('aria-atomic', 'true');
        options.container.appendChild(status);
        this.status = status;
    }

    /** The status element, for tests and styling. */
    get element(): HTMLElement {
        return this.status;
    }

    show(feedback: Readonly<ClipboardFeedback>): void {
        const options = this.options;
        if (!options) return;
        switch (feedback.kind) {
            case 'copy':
            case 'cut':
            case 'paste': {
                const keys = new Set<string>();
                const rowKeys = new Map<number, string | undefined>();
                for (const cell of feedback.cells) {
                    let rowKey = rowKeys.get(cell.displayIndex);
                    if (!rowKeys.has(cell.displayIndex)) {
                        rowKey = options.getRowKey(cell.displayIndex);
                        rowKeys.set(cell.displayIndex, rowKey);
                    }
                    if (rowKey !== undefined) keys.add(cellKey(rowKey, cell.colId));
                }
                this.highlight({ className: CLASSES[feedback.kind], keys });
                const text = options.text ?? DEFAULT_GRID_TEXT;
                const count = feedback.count;
                this.announce(
                    feedback.kind === 'copy'
                        ? count > 0
                            ? text.get('clipboardCopiedCells', { count })
                            : text.get('clipboardCopied')
                        : feedback.kind === 'cut'
                          ? count > 0
                              ? text.get('clipboardCutCells', { count })
                              : text.get('clipboardCut')
                          : count > 0
                            ? text.get('clipboardPastedCells', { count })
                            : text.get('clipboardPasted'),
                    false,
                );
                return;
            }
            case 'rejected': {
                const text = options.text ?? DEFAULT_GRID_TEXT;
                this.announce(
                    text.get('clipboardPasteRejected', {
                        reason: localizeReason(text, feedback.message),
                    }),
                    false,
                );
                return;
            }
            case 'stale':
                this.announce(
                    (options.text ?? DEFAULT_GRID_TEXT).get('clipboardPasteStale'),
                    false,
                );
                return;
            case 'readBlocked':
            case 'writeBlocked': {
                const view = options.container.ownerDocument.defaultView;
                const mac = /Mac|iPhone|iPad/.test(view?.navigator.platform ?? '');
                const paste = feedback.kind === 'readBlocked';
                const shortcut = `${mac ? '⌘' : 'Ctrl+'}${paste ? 'V' : 'C'}`;
                this.announce(
                    (options.text ?? DEFAULT_GRID_TEXT).get(
                        paste ? 'clipboardReadBlocked' : 'clipboardWriteBlocked',
                        { shortcut },
                    ),
                    true,
                );
            }
        }
    }

    /** Repaints the classes on rendered cells; called after every render. */
    afterRender(): void {
        const options = this.options;
        if (!options) return;
        const active = this.active;
        const seen = new Set<HTMLElement>();
        if (active) {
            const rowKeys = new Map<number, string | undefined>();
            for (const row of options.root.querySelectorAll<HTMLElement>(
                '.grid-row[data-row-index]',
            )) {
                if (row.closest('.grid-interaction-root') !== options.root) continue;
                const index = Number(row.dataset.rowIndex);
                if (!rowKeys.has(index)) rowKeys.set(index, options.getRowKey(index));
                const rowKey = rowKeys.get(index);
                if (rowKey === undefined) continue;
                for (const cell of row.querySelectorAll<HTMLElement>(
                    '.grid-cell[data-column-id]',
                )) {
                    if (cell.closest('.grid-row') !== row) continue;
                    if (active.keys.has(cellKey(rowKey, cell.dataset.columnId!))) {
                        seen.add(cell);
                        cell.classList.add(active.className);
                    }
                }
            }
        }
        for (const cell of this.painted)
            if (!seen.has(cell)) cell.classList.remove('grid-cell-copied', 'grid-cell-pasted');
        this.painted.clear();
        for (const cell of seen) this.painted.add(cell);
    }

    destroy(): void {
        if (!this.options) return;
        this.clearTimers();
        for (const cell of this.painted)
            cell.classList.remove('grid-cell-copied', 'grid-cell-pasted');
        this.painted.clear();
        this.active = null;
        this.status.remove();
        this.options = null;
    }

    private highlight(active: Active): void {
        const options = this.options!;
        // A new operation replaces the previous one. Removing the classes and reading layout
        // before adding them again restarts the animation on cells that keep them.
        for (const cell of this.painted)
            cell.classList.remove('grid-cell-copied', 'grid-cell-pasted');
        this.painted.clear();
        void options.root.offsetWidth;
        this.active = active.keys.size > 0 ? active : null;
        if (this.cellTimer !== null) clearTimeout(this.cellTimer);
        this.cellTimer = null;
        if (this.active)
            this.cellTimer = setTimeout(() => {
                this.cellTimer = null;
                this.active = null;
                this.afterRender();
            }, CLIPBOARD_FEEDBACK_MS);
        this.afterRender();
        options.requestFrame();
    }

    private announce(message: string, visible: boolean): void {
        // A repeated message must still change the text, or it is not announced again.
        this.alternate = !this.alternate;
        this.status.textContent = this.alternate ? message : `${message}\u200b`;
        this.status.classList.toggle('grid-clipboard-hint', visible);
        if (this.hintTimer !== null) clearTimeout(this.hintTimer);
        this.hintTimer = null;
        if (visible)
            this.hintTimer = setTimeout(() => {
                this.hintTimer = null;
                this.status.classList.remove('grid-clipboard-hint');
            }, CLIPBOARD_HINT_MS);
    }

    private clearTimers(): void {
        if (this.cellTimer !== null) clearTimeout(this.cellTimer);
        if (this.hintTimer !== null) clearTimeout(this.hintTimer);
        this.cellTimer = null;
        this.hintTimer = null;
    }
}
