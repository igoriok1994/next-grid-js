import {
    defineComponent,
    h,
    markRaw,
    onMounted,
    onUpdated,
    shallowRef,
    Teleport,
    type Component,
    type PropType,
    type ShallowRef,
    type VNode,
} from 'vue';
import type {
    CellEditorInstance,
    CellEditorParams,
    CellRendererInstance,
    CellRendererParams,
    PinnedCellRendererParams,
} from 'next-grid-js/core';
import { hostOf as findHost } from './binding.js';

/** One component teleported into an element the grid owns. */
interface TeleportEntry {
    readonly key: number;
    readonly container: HTMLElement;
    readonly component: Component;
    readonly params: ShallowRef<object>;
    /** Runs after each Vue render of this entry. */
    readonly onCommit?: () => void;
}

/**
 * The teleports of one `NextGrid`. Renderer and editor factories add entries while the grid
 * renders synchronously; `TeleportOutlet` renders them on Vue's next flush, inside the
 * application's tree, so they keep its `provide`/`inject` context, plugins and app config. A
 * change only bumps a version: the list is built once per outlet render, so adding or removing
 * many cells stays linear.
 */
export class TeleportHost {
    // Annotated so the declarations name only types Vue 3.4 has (its `ShallowRef` takes one
    // type argument, and `DefineComponent` fewer than 3.5's).
    readonly version: ShallowRef<number> = shallowRef(0);
    private readonly entries = new Map<number, TeleportEntry>();
    private next = 0;

    /** The current entries, in the order they were added. */
    list(): readonly TeleportEntry[] {
        return [...this.entries.values()];
    }

    add(
        container: HTMLElement,
        component: Component,
        params: object,
        onCommit?: () => void,
    ): TeleportEntry {
        const entry: TeleportEntry = markRaw({
            key: this.next++,
            container,
            component: markRaw(component),
            params: shallowRef(params),
            onCommit,
        });
        this.entries.set(entry.key, entry);
        this.version.value++;
        return entry;
    }

    update(entry: TeleportEntry, params: object): void {
        entry.params.value = params;
    }

    remove(entry: TeleportEntry): void {
        if (this.entries.delete(entry.key)) this.version.value++;
    }
}

const TeleportItem = defineComponent({
    name: 'NextGridTeleportItem',
    props: { entry: { type: Object as PropType<TeleportEntry>, required: true } },
    setup(props) {
        onMounted(() => props.entry.onCommit?.());
        onUpdated(() => props.entry.onCommit?.());
        return (): VNode => h(props.entry.component, { params: props.entry.params.value });
    },
});

/** Renders every teleport of a host. */
export const TeleportOutlet: Component = defineComponent({
    name: 'NextGridTeleports',
    props: { host: { type: Object as PropType<TeleportHost>, required: true } },
    setup(props) {
        return (): VNode[] => {
            // Reading the version subscribes the outlet to every change of the entries.
            void props.host.version.value;
            return props.host
                .list()
                .map((entry) =>
                    h(Teleport, { to: entry.container, key: entry.key }, [
                        h(TeleportItem, { entry }),
                    ]),
                );
        };
    },
});

const hostOf = (api: object): TeleportHost => findHost<TeleportHost>(api, 'next-grid-vue');

function createContainer(document: Document, className: string): HTMLElement {
    const element = document.createElement('div');
    element.className = className;
    return element;
}

/** The `params` prop of a Vue cell editor: the editor parameters and its controls. */
export interface VueCellEditorParams<T extends object> extends Readonly<CellEditorParams<T>> {
    /** Sets the value the grid reads when the edit commits. */
    readonly setValue: (value: unknown) => void;
    /** Commits the edit with the last value given to `setValue` (the initial value without one). */
    readonly commit: () => void;
    /** Cancels the edit. */
    readonly cancel: () => void;
}

type RendererFactory<P> = (params: P) => CellRendererInstance<never, P>;

// The same component gives the same factory, so definitions that call the helper in a render
// still compare equal and keep their renderers.
const rendererFactories = new WeakMap<Component, unknown>();
const pinnedFactories = new WeakMap<Component, unknown>();
const editorFactories = new WeakMap<Component, unknown>();

function rendererFactory<P extends { readonly api: object; readonly document: Document }>(
    cache: WeakMap<Component, unknown>,
    component: Component,
): RendererFactory<P> {
    const cached = cache.get(component);
    if (cached) return cached as RendererFactory<P>;
    const factory: RendererFactory<P> = (params) => {
        const host = hostOf(params.api);
        const element = createContainer(params.document, 'next-grid-vue-cell');
        const entry = host.add(element, component, params);
        return {
            element,
            update: (next: P): boolean => {
                host.update(entry, next);
                return true;
            },
            destroy: (): void => host.remove(entry),
        };
    };
    cache.set(component, factory);
    return factory;
}

/**
 * A `cellRenderer` that renders a Vue component in each cell. The component receives the
 * renderer parameters (`CellRendererParams`) as its `params` prop.
 */
export function vueCellRenderer<T extends object>(
    component: Component,
): (params: Readonly<CellRendererParams<T>>) => CellRendererInstance<T> {
    return rendererFactory(rendererFactories, component) as never;
}

/** A `pinnedCellRenderer` that renders a Vue component in pinned rows and totals. */
export function vuePinnedCellRenderer<T extends object>(
    component: Component,
): (
    params: Readonly<PinnedCellRendererParams<T>>,
) => CellRendererInstance<T, PinnedCellRendererParams<T>> {
    return rendererFactory(pinnedFactories, component) as never;
}

const FOCUSABLE =
    'input, select, textarea, button, [contenteditable=""], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

/**
 * A `cellEditor` that renders a Vue component. Its `params` prop holds the editor parameters and
 * `setValue`, `commit` and `cancel`; the grid reads the last `setValue` on commit. Focus moves to
 * the first focusable element once Vue has rendered the editor.
 */
export function vueCellEditor<T extends object>(
    component: Component,
): (params: Readonly<CellEditorParams<T>>) => CellEditorInstance {
    const cached = editorFactories.get(component);
    if (cached) return cached as (params: Readonly<CellEditorParams<T>>) => CellEditorInstance;
    const factory = (params: Readonly<CellEditorParams<T>>): CellEditorInstance => {
        const host = hostOf(params.api);
        const element = createContainer(params.document, 'next-grid-vue-editor');
        let value = params.value;
        let rendered = false;
        let focusPending = false;
        const focusContent = (): void => {
            const target = element.querySelector<HTMLElement>(FOCUSABLE);
            if (target) {
                focusPending = false;
                target.focus();
            }
        };
        const editorParams: VueCellEditorParams<T> = {
            ...params,
            setValue: (next) => void (value = next),
            commit: () => void params.api.commitEditing(value),
            cancel: () => void params.api.cancelEditing(),
        };
        const entry = host.add(element, component, editorParams, () => {
            rendered = true;
            if (focusPending) focusContent();
        });
        return {
            element,
            getValue: () => value,
            focus: (): void => {
                focusPending = true;
                if (rendered) focusContent();
            },
            destroy: () => host.remove(entry),
        };
    };
    editorFactories.set(component, factory);
    return factory;
}
