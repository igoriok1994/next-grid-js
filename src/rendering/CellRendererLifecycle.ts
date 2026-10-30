import type {
    GridApi,
    CellRendererParams,
    CellRendererInstance,
    GridErrorOperation,
} from '../types';
import type { NormalizedColumn } from '../model/ColumnModel';
import type { RowIdentityModel, RowIdentityError } from '../model/RowIdentityModel';
import { GridValueError, type ValueService } from '../model/ValueService.ts';
import type { CellSlot } from './RowPool';

export interface CellRendererContext<T extends object> {
    readonly api: GridApi<T>;
    readonly getIdentity: () => RowIdentityModel<T>;
}
interface RendererEntry<T extends object> {
    readonly instance: CellRendererInstance<T>;
    readonly destroy: CellRendererInstance<T>['destroy'];
    readonly mount?: CellRendererInstance<T>['mount'];
    readonly update?: CellRendererInstance<T>['update'];
    readonly element: HTMLElement;
    readonly rowId: string;
    readonly dataEpoch: string;
    readonly colId: string;
    sourceIndex: number;
}
type RendererOperation = Extract<GridErrorOperation, `renderer${string}`>;

/** Owns custom instances and roots; borrows values/API, never pool slots or scheduling. */
export class CellRendererLifecycle<T extends object> {
    private readonly renderers = new Map<CellSlot, RendererEntry<T>>();
    private readonly rendererInstances = new WeakSet<object>();
    private readonly rendererRoots = new WeakSet<HTMLElement>();

    constructor(
        private context: CellRendererContext<T> | null,
        private values: ValueService<T> | null,
    ) {}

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
        const previous = this.renderers!.get(cell);
        if (
            previous &&
            (previous.rowId !== rowId ||
                previous.dataEpoch !== dataEpoch ||
                previous.colId !== column.colId)
        )
            this.dispose(cell, errors);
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
        const current = this.renderers!.get(cell);
        if (current) {
            current.sourceIndex = sourceIndex;
            if (current.update) {
                const retained = invokeRenderer('rendererUpdate', column.colId, sourceIndex, () =>
                    current.update!.call(current.instance, params),
                );
                if (current.element.parentElement !== cell.content)
                    throw new GridValueError(
                        'rendererUpdate',
                        column.colId,
                        [sourceIndex],
                        'Renderer update must retain its owned root',
                    );
                if (retained) return;
            }
            this.dispose(cell, errors);
        }
        let candidate: CellRendererInstance<T> | undefined;
        let ownsCandidate = false;
        let root: HTMLElement | undefined;
        let destroy: CellRendererInstance<T>['destroy'] | undefined;
        let mount: CellRendererInstance<T>['mount'];
        let update: CellRendererInstance<T>['update'];
        try {
            candidate = invokeRenderer('rendererFactory', column.colId, sourceIndex, () =>
                column.cellRenderer!(params),
            );
            const instance = candidate;
            root = invokeRenderer('rendererFactory', column.colId, sourceIndex, () => {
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
            const entry: RendererEntry<T> = {
                instance,
                destroy: destroy!,
                mount,
                update,
                element: root,
                rowId,
                dataEpoch,
                colId: column.colId,
                sourceIndex,
            };
            this.renderers!.set(cell, entry);
            ownsCandidate = false;
            cell.content!.replaceChildren(root);
            invokeRenderer('rendererMount', column.colId, sourceIndex, () => mount?.call(instance));
            if (root.parentElement !== cell.content)
                throw new GridValueError(
                    'rendererMount',
                    column.colId,
                    [sourceIndex],
                    'Renderer mount must retain its owned root',
                );
        } catch (error) {
            if (ownsCandidate && candidate && typeof destroy === 'function') {
                try {
                    invokeRenderer('rendererDestroy', column.colId, sourceIndex, () =>
                        destroy!.call(candidate!),
                    );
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
            invokeRenderer('rendererDestroy', entry.colId, entry.sourceIndex, () =>
                entry.destroy.call(entry.instance),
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
    sourceIndex: number,
    callback: () => R,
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
            [sourceIndex],
            cause instanceof Error ? cause.message : String(cause),
            cause,
        );
    }
}
