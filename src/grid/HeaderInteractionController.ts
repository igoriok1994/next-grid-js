import { getNextSortModelForColumn } from '../data/client/ClientSideSort.ts';
import type { SortModel } from '../types.ts';

export interface HeaderSortCommand {
    readonly type: 'setSort';
    readonly sort: SortModel;
}

interface HeaderColumnTarget {
    readonly colId: string;
    readonly isSortable: boolean;
}

export interface HeaderInteractionControllerOptions {
    readonly root: HTMLElement;
    readonly isClientSide: () => boolean;
    readonly getColumn: (colId: string) => HeaderColumnTarget | undefined;
    readonly getSortModel: () => SortModel;
    readonly onCommand: (command: HeaderSortCommand) => void;
}

export class HeaderInteractionController {
    private readonly root: HTMLElement;
    private readonly options: HeaderInteractionControllerOptions;
    private destroyed = false;

    constructor(options: HeaderInteractionControllerOptions) {
        this.root = options.root;
        this.options = options;
        this.root.addEventListener('mousedown', this.onMouseDown);
        this.root.addEventListener('click', this.onClick);
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.root.removeEventListener('mousedown', this.onMouseDown);
        this.root.removeEventListener('click', this.onClick);
    }

    activateColumn(colId: string, additive = false): boolean {
        if (this.destroyed || !this.options.isClientSide()) return false;
        const column = this.options.getColumn(colId);
        if (!column?.isSortable) return false;
        this.options.onCommand({
            type: 'setSort',
            sort: getNextSortModelForColumn(this.options.getSortModel(), column.colId, additive),
        });
        return true;
    }

    private readonly onMouseDown = (event: MouseEvent): void => {
        if (event.button !== 2) return;
        const cell = closestTarget(event.target, '.grid-header-cell, .grid-header-group-cell');
        // Native secondary-button focus can re-enter navigation and reveal an offscreen cell.
        // Cancel the focus default on mousedown and leave the contextmenu event available.
        if (cell && this.root.contains(cell as Node)) event.preventDefault();
    };

    private readonly onClick = (event: MouseEvent): void => {
        if (event.defaultPrevented || closestTarget(event.target, '[data-header-control]')) return;
        const headerCell = closestTarget(event.target, '.grid-header-cell');
        if (!headerCell || !this.root.contains(headerCell as Node)) return;

        const colId = readDatasetValue(headerCell, 'columnId');
        if (!colId) return;
        this.activateColumn(colId, event.shiftKey);
    };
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

function isObject(value: unknown): value is object {
    return typeof value === 'object' && value !== null;
}
