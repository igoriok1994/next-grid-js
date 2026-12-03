import {
    createElement,
    useLayoutEffect,
    useMemo,
    useSyncExternalStore,
    type ComponentType,
    type ReactElement,
} from 'react';
import { createPortal } from 'react-dom';
import { hostOf as findHost } from './binding.js';
import type {
    CellEditorInstance,
    CellEditorParams,
    CellRendererInstance,
    CellRendererParams,
    PinnedCellRendererParams,
} from 'next-grid-js/core';

/** One component rendered through a portal into an element the grid owns. */
interface PortalEntry {
    readonly key: number;
    readonly container: HTMLElement;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    readonly component: ComponentType<any>;
    props: object;
    readonly listeners: Set<() => void>;
    /** Runs after each React commit of this entry. */
    readonly onCommit?: () => void;
}

/**
 * The portals of one `NextGrid`. Renderer and editor factories add entries while the grid renders
 * synchronously; `PortalOutlet` renders them on React's next commit, inside the application's
 * tree, so they keep its context (theme, router, store). A change only bumps a version: the list
 * is built once per outlet render, so adding or removing many cells stays linear.
 */
export class PortalHost {
    private readonly entries = new Map<number, PortalEntry>();
    private readonly listeners = new Set<() => void>();
    private version = 0;
    private next = 0;

    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    readonly getVersion = (): number => this.version;

    get size(): number {
        return this.entries.size;
    }

    /** The current entries, in the order they were added. */
    list(): readonly PortalEntry[] {
        return [...this.entries.values()];
    }

    add(
        container: HTMLElement,
        component: ComponentType<object>,
        props: object,
        onCommit?: () => void,
    ): PortalEntry {
        const entry: PortalEntry = {
            key: this.next++,
            container,
            component,
            props,
            listeners: new Set(),
            onCommit,
        };
        this.entries.set(entry.key, entry);
        this.publish();
        return entry;
    }

    update(entry: PortalEntry, props: object): void {
        entry.props = props;
        for (const listener of entry.listeners) listener();
    }

    remove(entry: PortalEntry): void {
        if (this.entries.delete(entry.key)) this.publish();
    }

    private publish(): void {
        this.version++;
        for (const listener of this.listeners) listener();
    }
}

function PortalItem({ entry }: { entry: PortalEntry }): ReactElement {
    const props = useSyncExternalStore(
        (listener) => {
            entry.listeners.add(listener);
            return (): boolean => entry.listeners.delete(listener);
        },
        () => entry.props,
        () => entry.props,
    );
    useLayoutEffect(() => entry.onCommit?.());
    return createElement(entry.component, props);
}

const serverVersion = (): number => 0;

/** Renders every portal of a host. Nothing renders on the server. */
export function PortalOutlet({ host }: { host: PortalHost }): ReactElement {
    const version = useSyncExternalStore(host.subscribe, host.getVersion, serverVersion);
    // The version stands for the entries: the list is rebuilt only when it changes.
    const entries = useMemo(() => host.list(), [host, version]);
    return createElement(
        'div',
        { hidden: true, 'data-next-grid-portals': '' },
        entries.map((entry) =>
            createPortal(createElement(PortalItem, { entry }), entry.container, String(entry.key)),
        ),
    );
}

const hostOf = (api: object): PortalHost => findHost<PortalHost>(api, 'next-grid-react');

function createContainer(document: Document, className: string): HTMLElement {
    const element = document.createElement('div');
    element.className = className;
    return element;
}

/** Props of a React cell renderer: the core's renderer parameters. */
export type CellRendererProps<T extends object> = Readonly<CellRendererParams<T>>;

/** Props of a React renderer for pinned rows and totals. */
export type PinnedCellRendererProps<T extends object> = Readonly<PinnedCellRendererParams<T>>;

/** Props of a React cell editor. */
export interface CellEditorProps<T extends object> extends Readonly<CellEditorParams<T>> {
    /** Sets the value the grid reads when the edit commits. */
    readonly setValue: (value: unknown) => void;
    /** Commits the edit with the last value given to `setValue` (the initial value without one). */
    readonly commit: () => void;
    /** Cancels the edit. */
    readonly cancel: () => void;
}

type RendererFactory<P> = (params: P) => CellRendererInstance<never, P>;

// The same component gives the same factory, so definitions that call the helper inline in a
// render still compare equal and keep their renderers.
const rendererFactories = new WeakMap<ComponentType<never>, unknown>();
const pinnedFactories = new WeakMap<ComponentType<never>, unknown>();
const editorFactories = new WeakMap<ComponentType<never>, unknown>();

function rendererFactory<P extends { readonly api: object; readonly document: Document }>(
    cache: WeakMap<ComponentType<never>, unknown>,
    component: ComponentType<P>,
): RendererFactory<P> {
    const cached = cache.get(component as ComponentType<never>);
    if (cached) return cached as RendererFactory<P>;
    const factory: RendererFactory<P> = (params) => {
        const host = hostOf(params.api);
        const element = createContainer(params.document, 'next-grid-react-cell');
        const entry = host.add(element, component as ComponentType<object>, params);
        return {
            element,
            update: (next: P): boolean => {
                host.update(entry, next);
                return true;
            },
            destroy: (): void => host.remove(entry),
        };
    };
    cache.set(component as ComponentType<never>, factory);
    return factory;
}

/** A `cellRenderer` that renders a React component in each cell. */
export function reactCellRenderer<T extends object>(
    component: ComponentType<CellRendererProps<T>>,
): (params: Readonly<CellRendererParams<T>>) => CellRendererInstance<T> {
    return rendererFactory(rendererFactories, component) as never;
}

/** A `pinnedCellRenderer` that renders a React component in pinned rows and totals. */
export function reactPinnedCellRenderer<T extends object>(
    component: ComponentType<PinnedCellRendererProps<T>>,
): (
    params: Readonly<PinnedCellRendererParams<T>>,
) => CellRendererInstance<T, PinnedCellRendererParams<T>> {
    return rendererFactory(pinnedFactories, component) as never;
}

const FOCUSABLE =
    'input, select, textarea, button, [contenteditable=""], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

/**
 * A `cellEditor` that renders a React component. The component reports its value with
 * `setValue`; the grid reads it on commit. Focus moves to the first focusable element once React
 * has rendered the editor.
 */
export function reactCellEditor<T extends object>(
    component: ComponentType<CellEditorProps<T>>,
): (params: Readonly<CellEditorParams<T>>) => CellEditorInstance {
    const cached = editorFactories.get(component as ComponentType<never>);
    if (cached) return cached as (params: Readonly<CellEditorParams<T>>) => CellEditorInstance;
    const factory = (params: Readonly<CellEditorParams<T>>): CellEditorInstance => {
        const host = hostOf(params.api);
        const element = createContainer(params.document, 'next-grid-react-editor');
        let value = params.value;
        let committed = false;
        let focusPending = false;
        const focusContent = (): void => {
            const target = element.querySelector<HTMLElement>(FOCUSABLE);
            if (target) {
                focusPending = false;
                target.focus();
            }
        };
        const props: CellEditorProps<T> = {
            ...params,
            setValue: (next) => void (value = next),
            commit: () => void params.api.commitEditing(value),
            cancel: () => void params.api.cancelEditing(),
        };
        const entry = host.add(element, component as ComponentType<object>, props, () => {
            committed = true;
            if (focusPending) focusContent();
        });
        return {
            element,
            getValue: () => value,
            focus: (): void => {
                focusPending = true;
                if (committed) focusContent();
            },
            destroy: () => host.remove(entry),
        };
    };
    editorFactories.set(component as ComponentType<never>, factory);
    return factory;
}
