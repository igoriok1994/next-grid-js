import type { OverlayMessages, OverlayState } from './OverlayModel.ts';
import { DEFAULT_GRID_TEXT, type GridText } from '../locale/GridText.ts';

export class OverlayRenderer {
    /** The overlay texts of this grid, for `resolveOverlayState`. */
    readonly messages: Required<OverlayMessages>;
    /** The error text when row heights cannot be prepared. */
    readonly rowHeightsError: string;
    private wrapper: HTMLElement | null;
    private noRows: HTMLElement | null;
    private loading: HTMLElement | null;
    private renderedKind = '';
    private renderedMessage = '';

    constructor(
        wrapper: HTMLElement,
        noRows: HTMLElement,
        loading: HTMLElement,
        text: GridText = DEFAULT_GRID_TEXT,
    ) {
        this.messages = Object.freeze({
            error: text.get('overlayError'),
            loading: text.get('overlayLoading'),
            processing: text.get('overlayProcessing'),
            empty: text.get('overlayEmpty'),
            noMatch: text.get('overlayNoMatch'),
        });
        this.rowHeightsError = text.get('overlayRowHeightsError');
        this.wrapper = wrapper;
        this.noRows = noRows;
        this.loading = loading;
    }

    render(state: OverlayState): void {
        if (!this.wrapper || !this.noRows || !this.loading) return;
        const message = state.kind === 'hidden' ? '' : state.message;
        if (this.renderedKind === state.kind && this.renderedMessage === message) return;

        this.renderedKind = state.kind;
        this.renderedMessage = message;
        this.wrapper.dataset.overlayState = state.kind;
        this.wrapper.classList.toggle('visible', state.kind !== 'hidden');
        this.wrapper.setAttribute('aria-hidden', String(state.kind === 'hidden'));

        if (state.kind === 'empty' || state.kind === 'noMatch') {
            bindSlot(this.noRows, message, 'status', 'polite');
            clearSlot(this.loading);
            return;
        }
        if (state.kind === 'error') {
            clearSlot(this.noRows);
            bindSlot(this.loading, message, 'alert', 'assertive');
            return;
        }
        if (state.kind === 'loading' || state.kind === 'processing') {
            clearSlot(this.noRows);
            bindSlot(this.loading, message, 'status', 'polite');
            return;
        }

        clearSlot(this.noRows);
        clearSlot(this.loading);
    }

    destroy(): void {
        if (this.wrapper && this.noRows && this.loading) {
            this.render({ kind: 'hidden' });
            delete this.wrapper.dataset.overlayState;
            this.wrapper.removeAttribute('aria-hidden');
        }
        this.wrapper = null;
        this.noRows = null;
        this.loading = null;
        this.renderedKind = '';
        this.renderedMessage = '';
    }
}

function bindSlot(
    slot: HTMLElement,
    message: string,
    role: 'alert' | 'status',
    ariaLive: 'assertive' | 'polite',
): void {
    slot.hidden = false;
    slot.textContent = message;
    slot.setAttribute('role', role);
    slot.setAttribute('aria-live', ariaLive);
}

function clearSlot(slot: HTMLElement): void {
    slot.hidden = true;
    slot.textContent = '';
    slot.removeAttribute('role');
    slot.removeAttribute('aria-live');
}
