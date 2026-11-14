import type { PaginationState } from '../types';
import { PAGE_SIZE_OPTIONS } from '../data/client/ClientSidePagination.ts';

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

    constructor(wrapper: HTMLElement, footer: HTMLElement) {
        this.wrapper = wrapper;
        this.footer = footer;
        const doc = footer.ownerDocument;
        this.firstButton = createNavigationButton(doc, 'first', '|<', 'First page');
        this.previousButton = createNavigationButton(doc, 'previous', '<', 'Previous page');
        this.nextButton = createNavigationButton(doc, 'next', '>', 'Next page');
        this.lastButton = createNavigationButton(doc, 'last', '>|', 'Last page');
        this.pageLabel = createText(doc, 'grid-pagination-page');
        this.rangeLabel = createText(doc, 'grid-pagination-range');
        this.pageSizeSelect = doc.createElement('select');
        this.pageSizeSelect.className = 'grid-pagination-page-size';
        this.pageSizeSelect.setAttribute('aria-label', 'Rows per page');
        this.pageSizeSelect.title = 'Rows per page';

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
        this.recovery.textContent = 'Unpin all columns';
        this.recovery.hidden = true;
        footer.replaceChildren(navigation, summary, this.recovery);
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

        setHidden(this.wrapper, !pagination.enabled && !pinBudgetExceeded && !rowBudgetExceeded);
        if (this.navigation) setHidden(this.navigation, !pagination.enabled);
        if (this.summary) setHidden(this.summary, !pagination.enabled);
        if (this.recovery) setHidden(this.recovery, !pinBudgetExceeded);
        if (rowBudgetExceeded && !this.rowRecovery && this.footer) {
            this.rowRecovery = this.footer.ownerDocument.createElement('button');
            this.rowRecovery.type = 'button';
            this.rowRecovery.className = 'grid-rows-clear-pinned';
            this.rowRecovery.textContent = 'Clear pinned rows';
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
            `Page ${pagination.page + 1} of ${estimated ? 'about ' : ''}${pageCount}`,
        );
        if (totalRowCount === 0) {
            setText(this.rangeLabel, '0 rows');
        } else {
            const firstRow = pagination.page * pagination.pageSize + 1;
            const lastRow = Math.min(totalRowCount, firstRow + pagination.pageSize - 1);
            setText(
                this.rangeLabel,
                `Rows ${firstRow}-${lastRow} of ${estimated ? 'about ' : ''}${totalRowCount}`,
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
