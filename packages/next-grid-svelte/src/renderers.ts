import { mount, unmount, type Component } from 'svelte';
import { writable, type Readable } from 'svelte/store';
import type {
    CellEditorInstance,
    CellEditorParams,
    CellRendererInstance,
    CellRendererParams,
    PinnedCellRendererParams,
} from 'next-grid-js/core';
import { hostOf as findHost } from './binding.js';

/** What the components of one grid share: the application context they mount with. */
export class MountHost {
    /** Mounted components; `destroy` of the grid unmounts each through its renderer. */
    readonly mounted = new Set<object>();

    constructor(public context: Map<unknown, unknown> | undefined) {}
}

const hostOf = (api: object): MountHost => findHost<MountHost>(api, 'next-grid-svelte');

/** Props of a Svelte renderer: the renderer parameters as a store, `$params` in markup. */
export interface SvelteRendererProps<P> {
    readonly params: Readable<P>;
}

/** Props of a Svelte cell renderer. */
export type SvelteCellRendererProps<T extends object> = SvelteRendererProps<
    Readonly<CellRendererParams<T>>
>;

/** Props of a Svelte renderer for pinned rows and totals. */
export type SveltePinnedCellRendererProps<T extends object> = SvelteRendererProps<
    Readonly<PinnedCellRendererParams<T>>
>;

/** The editor parameters and its controls. */
export interface SvelteCellEditorParams<T extends object> extends Readonly<CellEditorParams<T>> {
    /** Sets the value the grid reads when the edit commits. */
    readonly setValue: (value: unknown) => void;
    /** Commits the edit with the last value given to `setValue` (the initial value without one). */
    readonly commit: () => void;
    /** Cancels the edit. */
    readonly cancel: () => void;
}

/** Props of a Svelte cell editor. */
export interface SvelteCellEditorProps<T extends object> {
    readonly params: SvelteCellEditorParams<T>;
}

function createContainer(document: Document, className: string): HTMLElement {
    const element = document.createElement('div');
    element.className = className;
    return element;
}

type RendererFactory<P> = (params: P) => CellRendererInstance<never, P>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComponent = Component<any>;

// The same component gives the same factory, so definitions that call the helper in a render
// still compare equal and keep their renderers.
const rendererFactories = new WeakMap<AnyComponent, unknown>();
const pinnedFactories = new WeakMap<AnyComponent, unknown>();
const editorFactories = new WeakMap<AnyComponent, unknown>();

function rendererFactory<P extends { readonly api: object; readonly document: Document }>(
    cache: WeakMap<AnyComponent, unknown>,
    component: AnyComponent,
): RendererFactory<P> {
    const cached = cache.get(component);
    if (cached) return cached as RendererFactory<P>;
    const factory: RendererFactory<P> = (params) => {
        const host = hostOf(params.api);
        const element = createContainer(params.document, 'next-grid-svelte-cell');
        const store = writable(params);
        const instance = mount(component, {
            target: element,
            props: { params: store },
            context: host.context,
        });
        host.mounted.add(instance);
        return {
            element,
            update: (next: P): boolean => {
                store.set(next);
                return true;
            },
            destroy: (): void => {
                host.mounted.delete(instance);
                void unmount(instance);
            },
        };
    };
    cache.set(component, factory);
    return factory;
}

/**
 * A `cellRenderer` that mounts a Svelte component in each cell. The component receives the
 * renderer parameters as a `params` store.
 */
export function svelteCellRenderer<T extends object>(
    component: Component<SvelteCellRendererProps<T>>,
): (params: Readonly<CellRendererParams<T>>) => CellRendererInstance<T> {
    return rendererFactory(rendererFactories, component as AnyComponent) as never;
}

/** A `pinnedCellRenderer` that mounts a Svelte component in pinned rows and totals. */
export function sveltePinnedCellRenderer<T extends object>(
    component: Component<SveltePinnedCellRendererProps<T>>,
): (
    params: Readonly<PinnedCellRendererParams<T>>,
) => CellRendererInstance<T, PinnedCellRendererParams<T>> {
    return rendererFactory(pinnedFactories, component as AnyComponent) as never;
}

const FOCUSABLE =
    'input, select, textarea, button, [contenteditable=""], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

/**
 * A `cellEditor` that mounts a Svelte component. Its `params` prop holds the editor parameters
 * and `setValue`, `commit` and `cancel`; the grid reads the last `setValue` on commit. Focus
 * moves to the first focusable element.
 */
export function svelteCellEditor<T extends object>(
    component: Component<SvelteCellEditorProps<T>>,
): (params: Readonly<CellEditorParams<T>>) => CellEditorInstance {
    const cached = editorFactories.get(component as AnyComponent);
    if (cached) return cached as (params: Readonly<CellEditorParams<T>>) => CellEditorInstance;
    const factory = (params: Readonly<CellEditorParams<T>>): CellEditorInstance => {
        const host = hostOf(params.api);
        const element = createContainer(params.document, 'next-grid-svelte-editor');
        let value = params.value;
        const editorParams: SvelteCellEditorParams<T> = {
            ...params,
            setValue: (next) => void (value = next),
            commit: () => void params.api.commitEditing(value),
            cancel: () => void params.api.cancelEditing(),
        };
        const instance = mount(component, {
            target: element,
            props: { params: editorParams },
            context: host.context,
        });
        host.mounted.add(instance);
        return {
            element,
            getValue: () => value,
            // `mount` renders the markup synchronously.
            focus: (): void => element.querySelector<HTMLElement>(FOCUSABLE)?.focus(),
            destroy: (): void => {
                host.mounted.delete(instance);
                void unmount(instance);
            },
        };
    };
    editorFactories.set(component as AnyComponent, factory);
    return factory;
}
