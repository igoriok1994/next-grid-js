import type { PaginationState } from '../types';
import type { GridFooterPart, GridFooterPartFactory } from '../grid/modules/GridModules.ts';
import { PAGE_SIZE_OPTIONS } from '../data/client/ClientSidePagination.ts';
import { DEFAULT_GRID_TEXT, type GridText } from '../locale/GridText.ts';

type PaginationAction = 'first' | 'previous' | 'next' | 'last';

export class FooterRenderer {
    private wrapper: HTMLElement | null;
    private footer: HTMLElement | null;
    private firstButton: HTMLButtonElement | null;
    private previousButton: HTMLButtonElement | null;
    private nextButton: HTMLButtonElement | null;
    private lastButton: HTMLButtonElement | null;
    private pageLabel: HTMLElement | null;
    private rangeLabel: HTMLElement | null;
    private pageSizeSelect: HTMLSelectElement | null;
    private optionKey = '';
    private navigation: HTMLElement | null;
    private summary: HTMLElement | null;
    private recovery: HTMLButtonElement | null;
    private rowRecovery: HTMLButtonElement | null = null;
    /** Module controls, such as the Export control, after the built-in footer controls. */
    private parts: GridFooterPart[] = [];
    private readonly text: GridText;

    constructor(
        wrapper: HTMLElement,
        footer: HTMLElement,
        parts: readonly GridFooterPartFactory[] = [],
        text: GridText = DEFAULT_GRID_TEXT,
    ) {
        this.wrapper = wrapper;
        this.footer = footer;
        this.text = text;
        const doc = footer.ownerDocument;
        this.firstButton = createNavigationButton(doc, 'first', '|<', text.get('footerFirstPage'));
        this.previousButton = createNavigationButton(
            doc,
            'previous',
            '<',
            text.get('footerPreviousPage'),
        );
        this.nextButton = createNavigationButton(doc, 'next', '>', text.get('footerNextPage'));
        this.lastButton = createNavigationButton(doc, 'last', '>|', text.get('footerLastPage'));
        this.pageLabel = createText(doc, 'grid-pagination-page');
        this.rangeLabel = createText(doc, 'grid-pagination-range');
        this.pageSizeSelect = doc.createElement('select');
        this.pageSizeSelect.className = 'grid-pagination-page-size';
        this.pageSizeSelect.setAttribute('aria-label', text.get('footerRowsPerPage'));
        this.pageSizeSelect.title = text.get('footerRowsPerPage');

        const navigation = createText(doc, 'grid-pagination-navigation');
        navigation.append(
            this.firstButton,
            this.previousButton,
            this.pageLabel,
            this.nextButton,
            this.lastButton,
        );
        const summary = createText(doc, 'grid-pagination-summary');
        summary.append(this.rangeLabel, this.pageSizeSelect);
        this.navigation = navigation;
        this.summary = summary;
        this.recovery = doc.createElement('button');
        this.recovery.type = 'button';
        this.recovery.className = 'grid-columns-unpin-all';
        this.recovery.textContent = text.get('footerUnpinAllColumns');
        this.recovery.hidden = true;
        footer.replaceChildren(navigation, summary, this.recovery);
        for (const create of parts) {
            const part = create(doc);
            footer.appendChild(part.element);
            this.parts.push(part);
        }
    }

    /** Offers a click inside the footer to the module controls; true when one handled it. */
    handlePartClick(target: Element): boolean {
        return this.parts.some((part) => part.element.contains(target) && part.handleClick(target));
    }

    render(
        pagination: Readonly<PaginationState>,
        totalRowCount: number,
        pinBudgetExceeded = false,
        estimated = false,
        rowBudgetExceeded = false,
    ): void {
        if (
            !this.wrapper ||
            !this.firstButton ||
            !this.previousButton ||
            !this.nextButton ||
            !this.lastButton ||
            !this.pageLabel ||
            !this.rangeLabel ||
            !this.pageSizeSelect
        ) {
            return;
        }

        setHidden(
            this.wrapper,
            !pagination.enabled &&
                !pinBudgetExceeded &&
                !rowBudgetExceeded &&
                this.parts.length === 0,
        );
        if (this.navigation) setHidden(this.navigation, !pagination.enabled);
        if (this.summary) setHidden(this.summary, !pagination.enabled);
        if (this.recovery) setHidden(this.recovery, !pinBudgetExceeded);
        if (rowBudgetExceeded && !this.rowRecovery && this.footer) {
            this.rowRecovery = this.footer.ownerDocument.createElement('button');
            this.rowRecovery.type = 'button';
            this.rowRecovery.className = 'grid-rows-clear-pinned';
            this.rowRecovery.textContent = this.text.get('footerClearPinnedRows');
            this.footer.appendChild(this.rowRecovery);
        }
        if (this.rowRecovery) setHidden(this.rowRecovery, !rowBudgetExceeded);
        const pageCount = Math.max(1, Math.ceil(totalRowCount / pagination.pageSize));
        const atFirstPage = pagination.page === 0;
        const atLastPage = pagination.page >= pageCount - 1;
        const navigationDisabled = totalRowCount === 0;
        setDisabled(this.firstButton, navigationDisabled || atFirstPage);
        setDisabled(this.previousButton, navigationDisabled || atFirstPage);
        setDisabled(this.nextButton, navigationDisabled || atLastPage);
        setDisabled(this.lastButton, estimated || navigationDisabled || atLastPage);

        setText(
            this.pageLabel,
            this.text.get(estimated ? 'footerPageOfAbout' : 'footerPageOf', {
                page: pagination.page + 1,
                pageCount,
            }),
        );
        if (totalRowCount === 0) {
            setText(this.rangeLabel, this.text.get('footerNoRows'));
        } else {
            const firstRow = pagination.page * pagination.pageSize + 1;
            const lastRow = Math.min(totalRowCount, firstRow + pagination.pageSize - 1);
            setText(
                this.rangeLabel,
                this.text.get(estimated ? 'footerRowRangeAbout' : 'footerRowRange', {
                    first: firstRow,
                    last: lastRow,
                    total: totalRowCount,
                }),
            );
        }

        const sizes = PAGE_SIZE_OPTIONS.includes(pagination.pageSize)
            ? PAGE_SIZE_OPTIONS
            : [...PAGE_SIZE_OPTIONS, pagination.pageSize].sort((left, right) => left - right);
        const optionKey = sizes.join(',');
        if (optionKey !== this.optionKey) {
            const doc = this.pageSizeSelect.ownerDocument;
            this.pageSizeSelect.replaceChildren(
                ...sizes.map((size) => createPageSizeOption(doc, size)),
            );
            this.optionKey = optionKey;
        }
        const pageSize = String(pagination.pageSize);
        if (this.pageSizeSelect.value !== pageSize) this.pageSizeSelect.value = pageSize;
    }

    destroy(): void {
        for (const part of this.parts) part.destroy();
        this.parts = [];
        this.footer?.replaceChildren();
        if (this.wrapper) this.wrapper.hidden = true;
        this.wrapper = null;
        this.footer = null;
        this.firstButton = null;
        this.previousButton = null;
        this.nextButton = null;
        this.lastButton = null;
        this.pageLabel = null;
        this.rangeLabel = null;
        this.pageSizeSelect = null;
        this.optionKey = '';
        this.navigation = null;
        this.summary = null;
        this.recovery = null;
        this.rowRecovery = null;
    }
}

function createNavigationButton(
    doc: Document,
    action: PaginationAction,
    text: string,
    label: string,
): HTMLButtonElement {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'grid-pagination-button';
    button.dataset.paginationAction = action;
    button.textContent = text;
    button.setAttribute('aria-label', label);
    button.title = label;
    return button;
}

function createPageSizeOption(doc: Document, pageSize: number): HTMLOptionElement {
    const option = doc.createElement('option');
    option.value = String(pageSize);
    option.textContent = String(pageSize);
    return option;
}

function createText(doc: Document, className: string): HTMLSpanElement {
    const element = doc.createElement('span');
    element.className = className;
    return element;
}

function setHidden(element: HTMLElement, hidden: boolean): void {
    if (element.hidden !== hidden) element.hidden = hidden;
}

function setDisabled(element: HTMLButtonElement, disabled: boolean): void {
    if (element.disabled !== disabled) element.disabled = disabled;
}

function setText(element: HTMLElement, text: string): void {
    if (element.textContent !== text) element.textContent = text;
}
