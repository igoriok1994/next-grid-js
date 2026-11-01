import type { DataRowHeightParams, FullWidthParams, MountedRowContent } from '../types/layout';
import { GridValueError } from '../model/ValueService.ts';
import type { RowSlot } from './RowPool';
import type { RowIdentityError } from '../model/RowIdentityModel';

interface Entry<T extends object> {
    readonly params: Readonly<FullWidthParams<T>>;
    readonly instance: MountedRowContent<T> | null;
    readonly element: HTMLElement | null;
    readonly destroy?: () => void;
    readonly generation: number;
}

/** Disposable content inside retained shells; factories never own parent row DOM. */
export class RowContentLifecycle<T extends object> {
    private entries = new Map<RowSlot, Entry<T>>();
    private instances = new WeakSet<object>();
    private roots = new WeakSet<HTMLElement>();
    private factory: ((params: Readonly<FullWidthParams<T>>) => MountedRowContent<T>) | null;

    constructor(factory: (params: Readonly<FullWidthParams<T>>) => MountedRowContent<T>) {
        this.factory = factory;
    }

    bind(
        slot: RowSlot,
        params: Readonly<DataRowHeightParams<T>>,
        errors: (GridValueError | RowIdentityError)[],
        generation = 0,
    ): void {
        const previous = this.entries.get(slot);
        if (
            previous &&
            previous.generation === generation &&
            previous.params.data === params.data &&
            previous.params.sourceIndex === params.sourceIndex &&
            previous.params.dataVersion === params.dataVersion &&
            previous.params.displayIndex === slot.displayIndex
        )
            return;
        this.release(slot, errors);
        if (!this.factory || !slot.contentInner) return;
        const context = Object.freeze({
            ...params,
            displayIndex: slot.displayIndex,
            document: slot.element.ownerDocument,
        });
        let instance: MountedRowContent<T> | null = null;
        let destroy: (() => void) | undefined;
        let root: HTMLElement | null = null;
        let owned = false;
        try {
            instance = this.factory(context);
            if (!instance || typeof instance !== 'object' || this.instances.has(instance))
                throw new Error('Full-width factory must return a fresh owned instance');
            this.instances.add(instance);
            owned = true;
            destroy = instance.destroy;
            if (
                typeof destroy !== 'function' ||
                (instance.update !== undefined && typeof instance.update !== 'function')
            )
                throw new Error('Full-width content requires destroy and optional update methods');
            root = instance.element;
            const ElementClass = context.document.defaultView?.HTMLElement;
            if (
                !ElementClass ||
                !(root instanceof ElementClass) ||
                root.ownerDocument !== context.document ||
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
                params: context,
                instance,
                element: root,
                destroy,
                generation,
            });
        } catch (error) {
            if (owned && instance && typeof destroy === 'function') {
                try {
                    destroy.call(instance);
                } catch (cleanup) {
                    errors.push(
                        new GridValueError(
                            'rendererDestroy',
                            'fullWidth',
                            [params.sourceIndex],
                            String(cleanup),
                            cleanup,
                        ),
                    );
                }
            }
            slot.contentInner.textContent = 'Unable to display row';
            slot.contentHost?.classList.add('grid-cell-error');
            this.entries.set(slot, { params: context, instance: null, element: null, generation });
            errors.push(
                new GridValueError(
                    'rendererFactory',
                    'fullWidth',
                    [params.sourceIndex],
                    error instanceof Error ? error.message : String(error),
                    error,
                ),
            );
        }
    }

    release(slot: RowSlot, errors: (GridValueError | RowIdentityError)[]): void {
        const entry = this.entries.get(slot);
        if (!entry) return;
        this.entries.delete(slot);
        try {
            entry.destroy?.call(entry.instance);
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
            entry.element?.remove();
            slot.contentInner?.replaceChildren();
            if (slot.contentHost) slot.contentHost.hidden = true;
            slot.contentHost?.classList.remove('grid-cell-error');
        }
    }

    destroy(errors: GridValueError[]): void {
        for (const slot of this.entries.keys()) this.release(slot, errors);
        this.factory = null;
    }
}
