import type { PaginationState } from '../types.ts';

export interface FooterPaginationCommand {
    readonly type: 'setPagination';
    readonly pagination: Readonly<PaginationState>;
}

export interface FooterInteractionControllerOptions {
    readonly root: HTMLElement;
    readonly getPaginationState: () => Readonly<PaginationState>;
    readonly getTotalRowCount: () => number;
    readonly onCommand: (command: FooterPaginationCommand) => void;
    readonly onUnpinAll?: () => void;
    readonly onClearPinnedRows?: () => void;
    /** The footer Export button, with the format chosen next to it. */
    readonly onExport?: (format: string) => void;
}

export class FooterInteractionController {
    private readonly root: HTMLElement;
    private readonly options: FooterInteractionControllerOptions;
    private destroyed = false;

    constructor(options: FooterInteractionControllerOptions) {
        this.root = options.root;
        this.options = options;
        this.root.addEventListener('click', this.onClick);
        this.root.addEventListener('change', this.onChange);
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.root.removeEventListener('click', this.onClick);
        this.root.removeEventListener('change', this.onChange);
    }

    private readonly onClick = (event: MouseEvent): void => {
        const exportButton = closestTarget(event.target, '.grid-export-button');
        if (
            exportButton &&
            this.root.contains(exportButton as Node) &&
            !readBoolean(exportButton, 'disabled')
        ) {
            const select = (
                exportButton as HTMLElement
            ).parentElement?.querySelector<HTMLSelectElement>('.grid-export-format');
            const format = select?.value ?? (exportButton as HTMLElement).dataset.exportFormat;
            if (format) this.options.onExport?.(format);
            return;
        }
        const rowRecovery = closestTarget(event.target, '.grid-rows-clear-pinned');
        if (
            rowRecovery &&
            this.root.contains(rowRecovery as Node) &&
            !readBoolean(rowRecovery, 'disabled') &&
            !readBoolean(rowRecovery, 'hidden')
        ) {
            this.options.onClearPinnedRows?.();
            return;
        }
        const recovery = closestTarget(event.target, '.grid-columns-unpin-all');
        if (
            recovery &&
            this.root.contains(recovery as Node) &&
            !readBoolean(recovery, 'disabled') &&
            !readBoolean(recovery, 'hidden')
        ) {
            this.options.onUnpinAll?.();
            return;
        }
        const button = closestTarget(event.target, '[data-pagination-action]');
        if (!button || !this.root.contains(button as Node) || readBoolean(button, 'disabled')) {
            return;
        }

        const state = this.options.getPaginationState();
        const pageCount = Math.max(1, Math.ceil(this.options.getTotalRowCount() / state.pageSize));
        let page = state.page;
        switch (readDatasetValue(button, 'paginationAction')) {
            case 'first':
                page = 0;
                break;
            case 'previous':
                page = Math.max(0, state.page - 1);
                break;
            case 'next':
                page = Math.min(pageCount - 1, state.page + 1);
                break;
            case 'last':
                page = pageCount - 1;
                break;
            default:
                return;
        }
        this.emit({ ...state, page });
    };

    private readonly onChange = (event: Event): void => {
        const target = event.target;
        if (
            !isObject(target) ||
            readString(target, 'tagName') !== 'SELECT' ||
            !hasClass(target, 'grid-pagination-page-size') ||
            !this.root.contains(target as Node)
        ) {
            return;
        }
        const value = Reflect.get(target, 'value');
        this.emit({ enabled: true, page: 0, pageSize: Number(value) });
    };

    private emit(pagination: Readonly<PaginationState>): void {
        this.options.onCommand({ type: 'setPagination', pagination });
    }
}

interface ClosestTarget {
    closest(selector: string): unknown;
}

function closestTarget(target: EventTarget | null, selector: string): object | null {
    const candidate = target as unknown as Partial<ClosestTarget> | null;
    if (!isObject(candidate) || typeof candidate.closest !== 'function') {
        return null;
    }
    const match = candidate.closest(selector);
    return isObject(match) ? match : null;
}

function readDatasetValue(target: object, key: string): string | undefined {
    const dataset = Reflect.get(target, 'dataset');
    if (!isObject(dataset)) return undefined;
    const value = Reflect.get(dataset, key);
    return typeof value === 'string' ? value : undefined;
}

function readBoolean(target: object, key: string): boolean {
    return Reflect.get(target, key) === true;
}

function readString(target: object, key: string): string | undefined {
    const value = Reflect.get(target, key);
    return typeof value === 'string' ? value : undefined;
}

function hasClass(target: object, className: string): boolean {
    const classList = Reflect.get(target, 'classList');
    if (!isObject(classList)) return false;
    const contains = Reflect.get(classList, 'contains');
    return typeof contains === 'function' && contains.call(classList, className) === true;
}

function isObject(value: unknown): value is object {
    return typeof value === 'object' && value !== null;
}
