import type { DataRowHeightParams, DetailOptions } from '../types/layout';
import type { IndexRange } from '../types';
import type { RowContentSlot } from './RowPool';
import type { RowIdentityError } from '../model/RowIdentityModel';
import { GridValueError } from '../model/ValueService.ts';
import { DetailContentTask } from './DetailContentTask.ts';

type Errors = (GridValueError | RowIdentityError)[];
interface Entry<T extends object> {
    params: Readonly<DataRowHeightParams<T>> | null;
    readonly sourceIndex: number;
    readonly displayIndex: number;
    readonly generation: number;
    task: DetailContentTask<T> | null;
    root: HTMLElement | null;
    active: boolean;
    readonly children: Set<{ destroy(): void }>;
}

/** DOM consumption runs only in RowRenderer's guarded frame, never in a Promise callback. */
export class DetailContentLifecycle<T extends object> {
    private entries = new Map<RowContentSlot, Entry<T>>();
    private roots = new WeakSet<HTMLElement>();
    private instances = new WeakSet<object>();
    private options: Readonly<DetailOptions<T>> | null;
    private requestFrame: (() => void) | null;
    constructor(options: Readonly<DetailOptions<T>>, requestFrame: () => void) {
        this.options = options;
        this.requestFrame = requestFrame;
    }

    getRetiringFocusedOwner(
        range: Readonly<IndexRange>,
        rows: ReadonlyMap<number, Readonly<DataRowHeightParams<T>>> | undefined,
        generation: number,
    ): Readonly<{ displayIndex: number; data: T }> | null {
        for (const [slot, entry] of this.entries) {
            if (
                !entry.params ||
                !slot.contentHost?.contains(slot.element.ownerDocument.activeElement)
            )
                continue;
            const params = rows?.get(entry.displayIndex);
            if (
                entry.displayIndex < range.first ||
                entry.displayIndex > range.last ||
                !params ||
                !this.isCurrent(entry, params, entry.displayIndex, generation)
            )
                return { displayIndex: entry.displayIndex, data: entry.params.data };
        }
        return null;
    }

    private isCurrent(
        entry: Entry<T>,
        params: Readonly<DataRowHeightParams<T>>,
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
        params: Readonly<DataRowHeightParams<T>>,
        errors: Errors,
        generation: number,
    ): void {
        if (!this.options || !slot.contentInner) return;
        let entry = this.entries.get(slot);
        if (entry && !this.isCurrent(entry, params, slot.displayIndex, generation)) {
            this.release(slot, errors);
            entry = undefined;
        }
        if (!entry) {
            const next: Entry<T> = {
                params,
                sourceIndex: params.sourceIndex,
                displayIndex: slot.displayIndex,
                generation,
                task: null,
                root: null,
                active: true,
                children: new Set(),
            };
            this.entries.set(slot, next);
            entry = next;
            slot.contentInner.textContent = 'Loading details...';
            slot.contentHost?.classList.remove('grid-cell-error');
            const renderer = this.options.renderer;
            next.task = new DetailContentTask(
                (signal) =>
                    renderer(
                        Object.freeze({
                            ...params,
                            displayIndex: slot.displayIndex,
                            document: slot.element.ownerDocument,
                            signal,
                            registerChild: (child: { destroy(): void }): (() => void) => {
                                if (!next.active) {
                                    child.destroy();
                                    return (): void => {};
                                }
                                next.children.add(child);
                                return (): void => {
                                    next.children.delete(child);
                                };
                            },
                        }),
                    ),
                (): void => {
                    this.requestFrame?.();
                },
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
            entry.root = root;
            slot.contentInner.replaceChildren(root);
        } catch (error) {
            this.retire(entry, errors, false);
            slot.contentInner.textContent = 'Unable to load details';
            slot.contentHost?.classList.add('grid-cell-error');
            errors.push(
                new GridValueError(
                    'rendererFactory',
                    'detail',
                    [params.sourceIndex],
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
            for (const child of entry.children) {
                try {
                    child.destroy();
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
                }
            }
            entry.children.clear();
            entry.root?.remove();
            entry.root = null;
            if (clear) entry.params = null;
        }
    }

    release(slot: RowContentSlot, errors: Errors): void {
        const entry = this.entries.get(slot);
        if (!entry) return;
        this.entries.delete(slot);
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
    }
}
