import type {
    GridApi,
    CellRendererParams,
    CellRendererInstance,
    GridErrorOperation,
    PinnedCellRendererParams,
    RegionRowAddress,
} from '../types';
import { snapshotPinnedRowAddress, pinnedRowAddressKey } from '../model/PinnedRowModel.ts';
import type { NormalizedColumn } from '../model/ColumnModel';
import type { RowIdentityModel, RowIdentityError } from '../model/RowIdentityModel';
import { GridValueError, type ValueService } from '../model/ValueService.ts';
import type { CellSlot } from './RowPool';
import { cellEditorOf } from './CellText.ts';
import { writeCellClassCallback } from './ColumnSlotPresentation.ts';

/**
 * The element a renderer mounts in. Cells of a grid created without renderers have none until a
 * column gets a `cellRenderer` through `setColumnDefs`.
 */
function contentOf(cell: CellSlot): HTMLElement {
    if (cell.content) return cell.content;
    const content = cell.element.ownerDocument.createElement('span');
    content.className = 'grid-cell-content';
    // An open editor stays in place, so it keeps its input and focus.
    const editor = cellEditorOf(cell.element);
    while (cell.element.firstChild && cell.element.firstChild !== editor)
        cell.element.firstChild.remove();
    cell.element.insertBefore(content, editor);
    cell.content = content;
    return content;
}

export interface CellRendererContext<T extends object> {
    readonly api: GridApi<T>;
    readonly getIdentity: () => RowIdentityModel<T>;
    readonly ownership?: RendererOwnership;
}
export interface RendererOwnership {
    readonly instances: WeakSet<object>;
    readonly roots: WeakSet<HTMLElement>;
}
interface RendererOwner {
    readonly key: string;
    readonly sourceIndex?: number;
    readonly address?: Readonly<RegionRowAddress>;
}
interface RendererEntry {
    readonly instance: object;
    readonly destroy: () => void;
    readonly update?: (params: unknown) => boolean;
    readonly element: HTMLElement;
    readonly colId: string;
    /** The column's renderer function; replaced definitions recreate the instance. */
    readonly renderer: unknown;
    owner: RendererOwner;
}
type RendererOperation = Extract<GridErrorOperation, `renderer${string}`>;

/** Owns custom instances and roots; borrows values/API, never pool slots or scheduling. */
export class CellRendererLifecycle<T extends object> {
    private readonly renderers = new Map<CellSlot, RendererEntry>();
    private readonly rendererInstances: WeakSet<object>;
    private readonly rendererRoots: WeakSet<HTMLElement>;
    private context: CellRendererContext<T> | null;
    private values: ValueService<T> | null;

    constructor(context: CellRendererContext<T> | null, values: ValueService<T> | null) {
        this.context = context;
        this.values = values;
        this.rendererInstances = context?.ownership?.instances ?? new WeakSet<object>();
        this.rendererRoots = context?.ownership?.roots ?? new WeakSet<HTMLElement>();
    }

    getDataEpoch(): string {
        return this.assertContext().getIdentity().getDataEpoch();
    }

    bind(
        cell: CellSlot,
        column: Readonly<NormalizedColumn<T>>,
        data: T,
        sourceIndex: number,
        displayIndex: number,
        errors: (GridValueError | RowIdentityError)[],
    ): void {
        const context = this.assertContext();
        const identity = context.getIdentity();
        const rowId = invokeRenderer('rendererFactory', column.colId, sourceIndex, () => {
            const id = identity.getRowId(sourceIndex, data);
            if (id === undefined) throw new Error('Renderer row identity is unavailable');
            return id;
        });
        const dataEpoch = identity.getDataEpoch();
        const owner = { key: JSON.stringify(['body', dataEpoch, rowId]), sourceIndex };
        this.releaseDifferentOwner(cell, column.colId, owner, errors);
        const value = this.values!.getValue(column, data, sourceIndex);
        const params: Readonly<CellRendererParams<T>> = Object.freeze({
            data,
            colId: column.colId,
            value,
            formattedValue: this.values!.formatResolvedValue(column, data, sourceIndex, value),
            sourceIndex,
            displayIndex,
            rowId,
            dataEpoch,
            document: cell.element.ownerDocument,
            api: context.api,
        });
        this.bindPrepared(
            cell,
            column,
            params,
            owner,
            column.cellRenderer,
            () => column.cellRenderer!(params),
            errors,
        );
        writeCellClassCallback(cell, column, data, value, params.formattedValue, sourceIndex);
    }

    bindPinned(
        cell: CellSlot,
        column: Readonly<NormalizedColumn<T>>,
        data: T,
        address: Readonly<RegionRowAddress>,
        errors: (GridValueError | RowIdentityError)[],
    ): void {
        const context = this.assertContext();
        const canonical = snapshotPinnedRowAddress(address);
        const owner = { key: pinnedRowAddressKey(canonical), address: canonical };
        this.releaseDifferentOwner(cell, column.colId, owner, errors);
        const resolved = this.values!.resolvePinnedCell(column, data, canonical);
        const params: Readonly<PinnedCellRendererParams<T>> = Object.freeze({
            data,
            colId: column.colId,
            ...resolved,
            address: canonical,
            document: cell.element.ownerDocument,
            api: context.api,
        });
        this.bindPrepared(
            cell,
            column,
            params,
            owner,
            column.pinnedCellRenderer,
            () => column.pinnedCellRenderer!(params),
            errors,
        );
        writeCellClassCallback(cell, column, data, resolved.value, resolved.formattedValue);
    }

    private releaseDifferentOwner(
        cell: CellSlot,
        colId: string,
        owner: RendererOwner,
        errors: (GridValueError | RowIdentityError)[],
    ): void {
        const previous = this.renderers.get(cell);
        if (previous && (previous.owner.key !== owner.key || previous.colId !== colId))
            this.dispose(cell, errors);
    }

    private bindPrepared<P extends { readonly document: Document }>(
        cell: CellSlot,
        column: Readonly<NormalizedColumn<T>>,
        params: Readonly<P>,
        owner: RendererOwner,
        renderer: unknown,
        factory: () => CellRendererInstance<T, P>,
        errors: (GridValueError | RowIdentityError)[],
    ): void {
        const sourceIndex = owner.sourceIndex;
        const invoke = <R>(operation: RendererOperation, callback: () => R): R =>
            invokeRenderer(operation, column.colId, sourceIndex, callback, owner.address);
        const current = this.renderers!.get(cell);
        if (current) {
            current.owner = owner;
            if (current.update && current.renderer === renderer) {
                const retained = invoke('rendererUpdate', () => current.update!(params));
                if (current.element.parentElement !== cell.content)
                    invoke('rendererUpdate', (): never => {
                        throw new Error('Renderer update must retain its owned root');
                    });
                if (retained) return;
            }
            this.dispose(cell, errors);
        }
        let candidate: CellRendererInstance<T, P> | undefined;
        let ownsCandidate = false;
        let root: HTMLElement | undefined;
        let destroy: CellRendererInstance<T, P>['destroy'] | undefined;
        let mount: CellRendererInstance<T, P>['mount'];
        let update: CellRendererInstance<T, P>['update'];
        try {
            candidate = invoke('rendererFactory', factory);
            const instance = candidate;
            root = invoke('rendererFactory', () => {
                if (!instance || typeof instance !== 'object')
                    throw new TypeError('Renderer factory must return an instance');
                if (this.rendererInstances!.has(instance))
                    throw new Error('Renderer instance cannot be shared or reused');
                this.rendererInstances!.add(instance);
                ownsCandidate = true;
                destroy = instance.destroy;
                mount = instance.mount;
                update = instance.update;
                for (const name of ['destroy', 'mount', 'update'] as const) {
                    const method = { destroy, mount, update }[name];
                    if (
                        (name === 'destroy' || method !== undefined) &&
                        typeof method !== 'function'
                    )
                        throw new TypeError(`Renderer ${name} must be a function`);
                }
                const element = instance.element;
                const ElementClass = params.document.defaultView?.HTMLElement;
                if (
                    !ElementClass ||
                    !(element instanceof ElementClass) ||
                    element.ownerDocument !== params.document ||
                    element.parentNode ||
                    element.isConnected
                )
                    throw new TypeError(
                        'Renderer element must be a detached same-document HTMLElement',
                    );
                if (this.rendererRoots!.has(element))
                    throw new Error('Renderer root cannot be shared or reused');
                this.rendererRoots!.add(element);
                return element;
            });
            const entry: RendererEntry = {
                instance,
                destroy: destroy!,
                // Owner family and column are checked before this private type erasure.
                update: update
                    ? (next: unknown): boolean => update!.call(instance, next as Readonly<P>)
                    : undefined,
                element: root,
                colId: column.colId,
                renderer,
                owner,
            };
            this.renderers!.set(cell, entry);
            ownsCandidate = false;
            contentOf(cell).replaceChildren(root);
            invoke('rendererMount', () => mount?.call(instance));
            if (root.parentElement !== cell.content)
                invoke('rendererMount', (): never => {
                    throw new Error('Renderer mount must retain its owned root');
                });
        } catch (error) {
            if (ownsCandidate && candidate && typeof destroy === 'function') {
                try {
                    invoke('rendererDestroy', () => destroy!.call(candidate!));
                } catch (cleanup) {
                    if (cleanup instanceof GridValueError) errors.push(cleanup);
                    else throw cleanup;
                } finally {
                    root?.remove();
                }
            }
            throw error;
        }
    }
    dispose(cell: CellSlot, errors: (GridValueError | RowIdentityError)[]): void {
        const entry = this.renderers!.get(cell);
        if (!entry) return;
        this.renderers!.delete(cell);
        try {
            invokeRenderer(
                'rendererDestroy',
                entry.colId,
                entry.owner.sourceIndex,
                () => entry.destroy.call(entry.instance),
                entry.owner.address,
            );
        } catch (error) {
            if (error instanceof GridValueError) errors.push(error);
            else throw error;
        } finally {
            entry.element.remove();
        }
    }

    destroy(errors: (GridValueError | RowIdentityError)[]): void {
        for (const cell of this.renderers.keys()) this.dispose(cell, errors);
        this.context = null;
        this.values = null;
    }

    private assertContext(): CellRendererContext<T> {
        if (!this.context) throw new Error('Cell renderer lifecycle is destroyed');
        return this.context;
    }
}

function invokeRenderer<R>(
    operation: RendererOperation,
    colId: string,
    sourceIndex: number | undefined,
    callback: () => R,
    address?: Readonly<RegionRowAddress>,
): R {
    try {
        const result = callback();
        if (
            result !== null &&
            (typeof result === 'object' || typeof result === 'function') &&
            typeof Reflect.get(result, 'then') === 'function'
        ) {
            try {
                Promise.prototype.then.call(result, undefined, (): undefined => undefined);
            } catch {
                /* not a native Promise */
            }
            throw new TypeError('Renderer callbacks must be synchronous');
        }
        if (operation === 'rendererUpdate' && typeof result !== 'boolean')
            throw new TypeError('Renderer update must return a boolean');
        if (
            (operation === 'rendererMount' || operation === 'rendererDestroy') &&
            result !== undefined
        )
            throw new TypeError('Renderer mount/destroy must return void');
        return result;
    } catch (cause) {
        throw new GridValueError(
            operation,
            colId,
            sourceIndex === undefined ? [] : [sourceIndex],
            `${address ? `Pinned ${address.region} row ${JSON.stringify(address.id)}: ` : ''}${cause instanceof Error ? cause.message : String(cause)}`,
            cause,
        );
    }
}
