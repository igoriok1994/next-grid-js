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

    constructor(wrapper: HTMLElement, footer: HTMLElement) {
        this.wrapper = wrapper;
        this.footer = footer;
        this.firstButton = createNavigationButton('first', '|<', 'First page');
        this.previousButton = createNavigationButton('previous', '<', 'Previous page');
        this.nextButton = createNavigationButton('next', '>', 'Next page');
        this.lastButton = createNavigationButton('last', '>|', 'Last page');
        this.pageLabel = createText('grid-pagination-page');
        this.rangeLabel = createText('grid-pagination-range');
        this.pageSizeSelect = document.createElement('select');
        this.pageSizeSelect.className = 'grid-pagination-page-size';
        this.pageSizeSelect.setAttribute('aria-label', 'Rows per page');
        this.pageSizeSelect.title = 'Rows per page';

        const navigation = createText('grid-pagination-navigation');
        navigation.append(
            this.firstButton,
            this.previousButton,
            this.pageLabel,
            this.nextButton,
            this.lastButton,
        );
        const summary = createText('grid-pagination-summary');
        summary.append(this.rangeLabel, this.pageSizeSelect);
        footer.replaceChildren(navigation, summary);
    }

    render(
        pagination: Readonly<PaginationState>,
        totalRowCount: number,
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

        setHidden(this.wrapper, !pagination.enabled);
        const pageCount = Math.max(1, Math.ceil(totalRowCount / pagination.pageSize));
        const atFirstPage = pagination.page === 0;
        const atLastPage = pagination.page >= pageCount - 1;
        const navigationDisabled = totalRowCount === 0;
        setDisabled(this.firstButton, navigationDisabled || atFirstPage);
        setDisabled(this.previousButton, navigationDisabled || atFirstPage);
        setDisabled(this.nextButton, navigationDisabled || atLastPage);
        setDisabled(this.lastButton, navigationDisabled || atLastPage);

        setText(this.pageLabel, `Page ${pagination.page + 1} of ${pageCount}`);
        if (totalRowCount === 0) {
            setText(this.rangeLabel, '0 rows');
        } else {
            const firstRow = pagination.page * pagination.pageSize + 1;
            const lastRow = Math.min(totalRowCount, firstRow + pagination.pageSize - 1);
            setText(this.rangeLabel, `Rows ${firstRow}-${lastRow} of ${totalRowCount}`);
        }

        const sizes = PAGE_SIZE_OPTIONS.includes(pagination.pageSize)
            ? PAGE_SIZE_OPTIONS
            : [...PAGE_SIZE_OPTIONS, pagination.pageSize].sort((left, right) => left - right);
        const optionKey = sizes.join(',');
        if (optionKey !== this.optionKey) {
            this.pageSizeSelect.replaceChildren(...sizes.map(createPageSizeOption));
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
    }
}

function createNavigationButton(
    action: PaginationAction,
    text: string,
    label: string,
): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'grid-pagination-button';
    button.dataset.paginationAction = action;
    button.textContent = text;
    button.setAttribute('aria-label', label);
    button.title = label;
    return button;
}

function createPageSizeOption(pageSize: number): HTMLOptionElement {
    const option = document.createElement('option');
    option.value = String(pageSize);
    option.textContent = String(pageSize);
    return option;
}

function createText(className: string): HTMLSpanElement {
    const element = document.createElement('span');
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
