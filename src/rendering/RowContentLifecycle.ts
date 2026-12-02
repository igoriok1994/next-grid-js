import { DEFAULT_GRID_TEXT, type GridText } from '../locale/GridText.ts';
import type { FullWidthRenderer, MountedRowContent, RowContentParams } from '../types/layout';
import type { GridApi } from '../types/options';
import { GridValueError } from '../model/ValueService.ts';
import type { FullWidthRowDescriptor } from '../grid/GridRowContentController';
import type { RowSlot } from './RowPool';
import type { RowIdentityError } from '../model/RowIdentityModel';

type Errors = (GridValueError | RowIdentityError)[];
interface Services<T extends object> {
    readonly api: GridApi<T>;
    /** The grid's texts; English when omitted. */
    readonly text?: GridText;
    readonly beforeRetire?: (slot: RowSlot) => void;
    readonly attach?: (
        slot: RowSlot,
        params: Readonly<RowContentParams<T>>,
        inner: HTMLElement,
    ) => void;
    readonly detach?: (slot: RowSlot) => void;
}
interface Entry<T extends object> {
    readonly descriptor: Readonly<FullWidthRowDescriptor<T>>;
    readonly params: Readonly<RowContentParams<T>>;
    readonly instance: MountedRowContent<T, RowContentParams<T>> | null;
    readonly element: HTMLElement | null;
    readonly destroy?: () => void;
    readonly update?: (params: Readonly<RowContentParams<T>>) => void;
    readonly ownerGeneration: number;
}

/** Disposable content inside retained shells; factories never own parent row DOM. */
export class RowContentLifecycle<T extends object> {
    private readonly entries = new Map<RowSlot, Entry<T>>();
    private readonly instances = new WeakSet<object>();
    private readonly roots = new WeakSet<HTMLElement>();
    private generation = 0;
    private factory: FullWidthRenderer<T> | null;
    private services: Services<T> | null;

    constructor(factory: FullWidthRenderer<T>, services: Services<T>) {
        this.factory = factory;
        this.services = services;
    }

    bind(
        slot: RowSlot,
        descriptor: Readonly<FullWidthRowDescriptor<T>>,
        errors: Errors,
        ownerGeneration = 0,
    ): void {
        const previous = this.entries.get(slot);
        const sameOwner =
            previous?.descriptor.key === descriptor.key &&
            previous.ownerGeneration === ownerGeneration;
        if (sameOwner && sameContext(previous, descriptor)) return;
        if (!this.factory || !this.services || !slot.contentInner) return;
        if (sameOwner && previous.instance && previous.update) {
            const params = this.context(slot, descriptor, previous.params.mountGeneration);
            try {
                this.services.detach?.(slot);
                const updateResult: unknown = previous.update.call(previous.instance, params);
                if (
                    updateResult &&
                    (typeof updateResult === 'object' || typeof updateResult === 'function') &&
                    typeof Reflect.get(updateResult, 'then') === 'function'
                ) {
                    void Promise.resolve(updateResult).catch((): void => {});
                    throw new Error('Full-width update must be synchronous');
                }
                if (
                    previous.element !== previous.instance.element ||
                    previous.element?.parentNode !== slot.contentInner
                )
                    throw new Error('Full-width update must retain its adopted root');
                this.entries.set(slot, { ...previous, descriptor, params });
                this.services.attach?.(slot, params, slot.contentInner);
            } catch (error) {
                this.release(slot, errors);
                this.fail(
                    slot,
                    descriptor,
                    params,
                    ownerGeneration,
                    'rendererUpdate',
                    error,
                    errors,
                );
            }
            return;
        }
        this.release(slot, errors);
        const params = this.context(slot, descriptor, ++this.generation);
        let instance: MountedRowContent<T, RowContentParams<T>> | null = null;
        let destroy: (() => void) | undefined;
        let owned = false;
        try {
            const result: unknown = this.factory(params);
            if (
                result &&
                (typeof result === 'object' || typeof result === 'function') &&
                typeof Reflect.get(result, 'then') === 'function'
            ) {
                retireAsyncResult(result, this.instances, this.roots);
                throw new Error('Full-width factories must return synchronous content');
            }
            if (!result || typeof result !== 'object' || this.instances.has(result))
                throw new Error('Full-width factory must return a fresh owned instance');
            instance = result as MountedRowContent<T, RowContentParams<T>>;
            this.instances.add(instance);
            owned = true;
            destroy = instance.destroy;
            const update = instance.update;
            if (
                typeof destroy !== 'function' ||
                (update !== undefined && typeof update !== 'function')
            )
                throw new Error('Full-width content requires destroy and optional update methods');
            const root = instance.element;
            const ElementClass = params.document.defaultView?.HTMLElement;
            if (
                !ElementClass ||
                !(root instanceof ElementClass) ||
                root.ownerDocument !== params.document ||
                root.parentNode ||
                root.isConnected ||
                this.roots.has(root)
            )
                throw new Error(
                    'Full-width root must be detached, unique and from the host document',
                );
            this.roots.add(root);
            slot.contentHost?.classList.remove('grid-cell-error');
            slot.contentInner.replaceChildren(root);
            this.entries.set(slot, {
                descriptor,
                params,
                instance,
                element: root,
                destroy,
                update,
                ownerGeneration,
            });
            this.services.attach?.(slot, params, slot.contentInner);
        } catch (error) {
            if (this.entries.has(slot)) this.release(slot, errors);
            else if (owned && instance && typeof destroy === 'function')
                this.dispose(instance, destroy, descriptor.params.sourceIndex, errors);
            this.fail(slot, descriptor, params, ownerGeneration, 'rendererFactory', error, errors);
        }
    }

    release(slot: RowSlot, errors: Errors): void {
        const entry = this.entries.get(slot);
        if (!entry) return;
        this.entries.delete(slot);
        try {
            this.services?.detach?.(slot);
            this.services?.beforeRetire?.(slot);
        } catch (error) {
            errors.push(
                new GridValueError(
                    'rendererDestroy',
                    'fullWidth',
                    [entry.params.sourceIndex],
                    String(error),
                    error,
                ),
            );
        } finally {
            if (entry.instance && entry.destroy)
                this.dispose(entry.instance, entry.destroy, entry.params.sourceIndex, errors);
            entry.element?.remove();
            slot.contentInner?.replaceChildren();
            if (slot.contentHost) slot.contentHost.hidden = true;
            slot.contentHost?.classList.remove('grid-cell-error');
        }
    }

    destroy(errors: GridValueError[]): void {
        for (const slot of this.entries.keys()) this.release(slot, errors);
        this.factory = null;
        this.services = null;
    }

    private context(
        slot: RowSlot,
        row: Readonly<FullWidthRowDescriptor<T>>,
        mountGeneration: number,
    ): Readonly<RowContentParams<T>> {
        return Object.freeze({
            ...row.params,
            displayIndex: row.displayIndex,
            document: slot.element.ownerDocument,
            mountGeneration,
            api: this.services!.api,
        });
    }
    private dispose(
        instance: object,
        destroy: () => void,
        sourceIndex: number,
        errors: Errors,
    ): void {
        try {
            destroy.call(instance);
        } catch (error) {
            errors.push(
                new GridValueError(
                    'rendererDestroy',
                    'fullWidth',
                    [sourceIndex],
                    String(error),
                    error,
                ),
            );
        }
    }
    private fail(
        slot: RowSlot,
        descriptor: Readonly<FullWidthRowDescriptor<T>>,
        params: Readonly<RowContentParams<T>>,
        ownerGeneration: number,
        operation: 'rendererFactory' | 'rendererUpdate',
        error: unknown,
        errors: Errors,
    ): void {
        slot.contentInner!.textContent = (this.services?.text ?? DEFAULT_GRID_TEXT).get(
            'rowContentError',
        );
        slot.contentHost?.classList.add('grid-cell-error');
        this.entries.set(slot, {
            descriptor,
            params,
            instance: null,
            element: null,
            ownerGeneration,
        });
        errors.push(
            new GridValueError(
                operation,
                'fullWidth',
                [params.sourceIndex],
                error instanceof Error ? error.message : String(error),
                error,
            ),
        );
    }
}

function sameContext<T extends object>(
    entry: Entry<T>,
    row: Readonly<FullWidthRowDescriptor<T>>,
): boolean {
    return (
        entry.descriptor.bindingContext === row.bindingContext &&
        entry.descriptor.contentRevision === row.contentRevision &&
        entry.params.data === row.params.data &&
        entry.params.sourceIndex === row.params.sourceIndex &&
        entry.params.dataVersion === row.params.dataVersion &&
        entry.params.displayIndex === row.displayIndex
    );
}

/** Invalid async results get a detached cleanup observer, never a Grid/API/slot closure. */
function retireAsyncResult(
    result: object,
    instances: WeakSet<object>,
    roots: WeakSet<HTMLElement>,
): void {
    void Promise.resolve(result).then(
        (value) => {
            if (!value || typeof value !== 'object' || instances.has(value)) return;
            try {
                const destroy: unknown = Reflect.get(value, 'destroy');
                const root: unknown = Reflect.get(value, 'element');
                if (
                    typeof destroy !== 'function' ||
                    !root ||
                    typeof root !== 'object' ||
                    Reflect.get(root, 'parentNode') ||
                    Reflect.get(root, 'isConnected') ||
                    roots.has(root as HTMLElement)
                )
                    return;
                instances.add(value);
                destroy.call(value);
            } catch {
                /* Invalid late content cannot report through a retired Grid. */
            }
        },
        (): void => {},
    );
}
