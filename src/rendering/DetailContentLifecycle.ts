import { DEFAULT_GRID_TEXT, type GridText } from '../locale/GridText.ts';
import type {
    RealRowParams,
    DetailOptions,
    DetailContentParams,
    MountedRowContent,
} from '../types/layout';
import type { IndexRange } from '../types';
import type { RowContentSlot } from './RowPool';
import type { RowIdentityError } from '../model/RowIdentityModel';
import { GridValueError } from '../model/ValueService.ts';
import { DetailContentTask } from './DetailContentTask.ts';
import type { GridApi } from '../types/options';
import { realRowAddressKey, snapshotRealRowAddress } from '../model/RealRowAddress.ts';
import { DetailChildRegistry } from './DetailChildRegistry.ts';
import type { FullWidthRowDescriptor } from '../grid/GridRowContentController';

type Errors = (GridValueError | RowIdentityError)[];
interface Entry<T extends object> {
    params: Readonly<RealRowParams<T>> | null;
    readonly sourceIndex: number;
    readonly displayIndex: number;
    readonly generation: number;
    readonly ownerKey: string;
    context: Readonly<DetailContentParams<T>> | null;
    instance: MountedRowContent<T> | null;
    update?: (params: Readonly<DetailContentParams<T>>) => void;
    task: DetailContentTask<T> | null;
    root: HTMLElement | null;
    active: boolean;
    readonly children: DetailChildRegistry;
}

interface Services<T extends object> {
    /** The grid's texts; English when omitted. */
    readonly text?: GridText;
    readonly attach?: (
        slot: RowContentSlot,
        params: Readonly<DetailContentParams<T>>,
        inner: HTMLElement,
    ) => void;
    readonly detach?: (slot: RowContentSlot) => void;
}

/** DOM consumption runs only in RowRenderer's guarded frame, never in a Promise callback. */
export class DetailContentLifecycle<T extends object> {
    private entries = new Map<RowContentSlot, Entry<T>>();
    private roots = new WeakSet<HTMLElement>();
    private instances = new WeakSet<object>();
    private readonly ownership = { instances: new WeakSet<object>(), roots: new WeakSet<object>() };
    private options: Readonly<DetailOptions<T>> | null;
    private requestFrame: (() => void) | null;
    private api: GridApi<T> | null;
    private mountGeneration = 0;
    private services: Readonly<Services<T>> | null;
    constructor(
        options: Readonly<DetailOptions<T>>,
        requestFrame: () => void,
        api: GridApi<T>,
        services?: Readonly<Services<T>>,
    ) {
        this.options = options;
        this.requestFrame = requestFrame;
        this.api = api;
        this.services = services ?? null;
    }

    getRetiringFocusedOwner(
        range: Readonly<IndexRange>,
        rows: ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>> | undefined,
        generation: number,
    ): Readonly<{
        displayIndex: number;
        data: T;
        address: import('../types/layout').RealRowAddress;
    }> | null {
        for (const [slot, entry] of this.entries) {
            if (
                !entry.params ||
                !slot.contentHost?.contains(slot.element.ownerDocument.activeElement)
            )
                continue;
            const row = rows?.get(entry.displayIndex);
            if (
                entry.displayIndex < range.first ||
                entry.displayIndex > range.last ||
                !row ||
                row.key !== entry.ownerKey ||
                entry.generation !== generation ||
                entry.sourceIndex !== row.params.sourceIndex ||
                (!this.isCurrent(entry, row.params, entry.displayIndex, generation) &&
                    !entry.update)
            )
                return {
                    displayIndex: entry.displayIndex,
                    data: entry.params.data,
                    address: snapshotRealRowAddress(Reflect.get(entry.params, 'address')),
                };
        }
        return null;
    }

    private isCurrent(
        entry: Entry<T>,
        params: Readonly<RealRowParams<T>>,
        displayIndex: number,
        generation: number,
    ): boolean {
        return (
            entry.generation === generation &&
            entry.params?.data === params.data &&
            entry.params.dataVersion === params.dataVersion &&
            entry.sourceIndex === params.sourceIndex &&
            entry.displayIndex === displayIndex
        );
    }

    bind(
        slot: RowContentSlot,
        params: Readonly<RealRowParams<T>>,
        errors: Errors,
        generation: number,
        ownerKey?: string,
    ): void {
        if (!this.options || !this.api || !slot.contentInner) return;
        const address = snapshotRealRowAddress(Reflect.get(params, 'address'));
        const key = ownerKey ?? realRowAddressKey(address);
        let entry = this.entries.get(slot);
        const sameOwner =
            entry?.generation === generation &&
            entry.ownerKey === key &&
            entry.sourceIndex === params.sourceIndex &&
            entry.displayIndex === slot.displayIndex;
        if (
            entry &&
            sameOwner &&
            !this.isCurrent(entry, params, slot.displayIndex, generation) &&
            entry.active &&
            entry.instance &&
            entry.update &&
            entry.context
        ) {
            entry.params = params;
            const context = Object.freeze({ ...entry.context, ...params, address });
            entry.context = context;
            try {
                this.services?.detach?.(slot);
                const result: unknown = entry.update.call(entry.instance, context);
                if (
                    result &&
                    (typeof result === 'object' || typeof result === 'function') &&
                    typeof Reflect.get(result, 'then') === 'function'
                ) {
                    void Promise.resolve(result).catch((): void => {});
                    throw new Error('Detail update must be synchronous');
                }
                if (
                    entry.instance.element !== entry.root ||
                    entry.root?.parentNode !== slot.contentInner
                )
                    throw new Error('Detail update must retain its adopted root');
                this.services?.attach?.(slot, context, slot.contentInner);
            } catch (error) {
                this.fail(slot, entry, params, error, errors, 'rendererUpdate');
            }
            return;
        }
        if (
            entry &&
            (!sameOwner || !this.isCurrent(entry, params, slot.displayIndex, generation))
        ) {
            this.release(slot, errors);
            entry = undefined;
        }
        if (!entry) {
            const next: Entry<T> = {
                params,
                sourceIndex: params.sourceIndex,
                displayIndex: slot.displayIndex,
                generation,
                ownerKey: key,
                context: null,
                instance: null,
                task: null,
                root: null,
                active: true,
                children: new DetailChildRegistry(),
            };
            this.entries.set(slot, next);
            entry = next;
            slot.contentInner.textContent = (this.services?.text ?? DEFAULT_GRID_TEXT).get(
                'detailLoading',
            );
            slot.contentHost?.classList.remove('grid-cell-error');
            const renderer = this.options.renderer;
            const api = this.api;
            const mountGeneration = ++this.mountGeneration;
            next.task = new DetailContentTask(
                (signal) => {
                    next.context = Object.freeze({
                        ...params,
                        address,
                        api,
                        mountGeneration,
                        displayIndex: slot.displayIndex,
                        document: slot.element.ownerDocument,
                        signal,
                        registerChild: next.children.register,
                    });
                    return renderer(next.context);
                },
                (): void => {
                    this.requestFrame?.();
                },
                this.ownership,
            );
        }
        const result = entry.task?.consume();
        if (!result) return;
        try {
            if (result.kind === 'error') throw result.error;
            const instance = result.content;
            const root = instance.element;
            const ElementClass = slot.element.ownerDocument.defaultView?.HTMLElement;
            if (
                this.instances.has(instance) ||
                !ElementClass ||
                !(root instanceof ElementClass) ||
                root.ownerDocument !== slot.element.ownerDocument ||
                root.parentNode ||
                root.isConnected ||
                this.roots.has(root)
            )
                throw new Error('Detail content must own a unique detached same-document root');
            this.instances.add(instance);
            this.roots.add(root);
            if (instance.update !== undefined && typeof instance.update !== 'function')
                throw new Error('Detail update must be a function');
            entry.instance = instance;
            entry.update = instance.update;
            entry.root = root;
            slot.contentInner.replaceChildren(root);
            this.services?.attach?.(slot, entry.context!, slot.contentInner);
        } catch (error) {
            this.fail(slot, entry, params, error, errors, 'rendererFactory');
        }
    }

    private fail(
        slot: RowContentSlot,
        entry: Entry<T>,
        params: Readonly<RealRowParams<T>>,
        error: unknown,
        errors: Errors,
        operation: 'rendererFactory' | 'rendererUpdate',
    ): void {
        this.detach(slot, entry, errors);
        this.retire(entry, errors, false);
        slot.contentInner!.textContent = (this.services?.text ?? DEFAULT_GRID_TEXT).get(
            'detailLoadError',
        );
        slot.contentHost?.classList.add('grid-cell-error');
        errors.push(
            new GridValueError(
                operation,
                'detail',
                [params.sourceIndex],
                error instanceof Error ? error.message : String(error),
                error,
            ),
        );
    }

    private detach(slot: RowContentSlot, entry: Entry<T>, errors: Errors): void {
        try {
            this.services?.detach?.(slot);
        } catch (error) {
            errors.push(
                new GridValueError(
                    'rendererDestroy',
                    'detail',
                    [entry.sourceIndex],
                    error instanceof Error ? error.message : String(error),
                    error,
                ),
            );
        }
    }

    private retire(entry: Entry<T>, errors: Errors, clear = true): void {
        entry.active = false;
        const task = entry.task;
        entry.task = null;
        try {
            task?.destroy();
        } catch (error) {
            errors.push(
                new GridValueError(
                    'rendererDestroy',
                    'detail',
                    [entry.sourceIndex],
                    String(error),
                    error,
                ),
            );
        } finally {
            entry.children.destroy((error): void => {
                errors.push(
                    new GridValueError(
                        'rendererDestroy',
                        'detail',
                        [entry.sourceIndex],
                        String(error),
                        error,
                    ),
                );
            });
            entry.root?.remove();
            entry.root = null;
            entry.instance = null;
            entry.update = undefined;
            entry.context = null;
            if (clear) entry.params = null;
        }
    }

    release(slot: RowContentSlot, errors: Errors): void {
        const entry = this.entries.get(slot);
        if (!entry) return;
        this.entries.delete(slot);
        this.detach(slot, entry, errors);
        this.retire(entry, errors);
        slot.contentInner?.replaceChildren();
        if (slot.contentHost) {
            slot.contentHost.hidden = true;
            slot.contentHost.removeAttribute('id');
        }
    }

    destroy(errors: Errors): void {
        for (const slot of this.entries.keys()) this.release(slot, errors);
        this.options = null;
        this.requestFrame = null;
        this.api = null;
        this.services = null;
    }
}
