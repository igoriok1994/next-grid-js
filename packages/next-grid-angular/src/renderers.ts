import {
    createComponent,
    type ApplicationRef,
    type ComponentRef,
    type EnvironmentInjector,
    type Injector,
    type NgZone,
    type Type,
} from '@angular/core';
import type {
    CellEditorInstance,
    CellEditorParams,
    CellRendererInstance,
    CellRendererParams,
    PinnedCellRendererParams,
} from 'next-grid-js/core';
import { EditorControls, focusFirst, hostOf as findHost } from './binding.js';

/**
 * What the components of one grid share: the injectors they are created with, the application
 * they attach to, and the components that are alive, so the grid's component can destroy any the
 * grid did not.
 */
export class ComponentHost {
    private readonly live = new Set<ComponentRef<unknown>>();

    constructor(
        private readonly injector: Injector,
        private readonly environment: EnvironmentInjector,
        private readonly app: ApplicationRef,
        readonly zone: NgZone,
    ) {}

    /**
     * Creates the component in `container` with `params` and renders it at once, so its content
     * is in the DOM when the grid's call returns. The view is attached to the application, so
     * `AsyncPipe`, signals and `markForCheck` inside it work.
     */
    mount<C>(component: Type<C>, container: HTMLElement, params: object): ComponentRef<C> {
        const ref = createComponent(component, {
            environmentInjector: this.environment,
            elementInjector: this.injector,
        });
        this.live.add(ref);
        try {
            container.append(ref.location.nativeElement as HTMLElement);
            ref.setInput('params', params);
            this.app.attachView(ref.hostView);
            ref.changeDetectorRef.detectChanges();
        } catch (error) {
            this.destroy(ref);
            throw error;
        }
        return ref;
    }

    /** New params, rendered at once. */
    update(ref: ComponentRef<unknown>, params: object): void {
        ref.setInput('params', params);
        ref.changeDetectorRef.detectChanges();
    }

    /** Destroys one component; destroying detaches its view from the application. */
    destroy(ref: ComponentRef<unknown>): void {
        if (this.live.delete(ref)) ref.destroy();
    }

    /** Destroys the components the grid did not; one that fails does not keep the rest alive. */
    destroyAll(): void {
        const errors: unknown[] = [];
        for (const ref of [...this.live])
            try {
                this.destroy(ref);
            } catch (error) {
                errors.push(error);
            }
        if (errors.length === 1) throw errors[0];
        if (errors.length) throw new AggregateError(errors, 'Destroying components failed');
    }

    /** How many components are alive. */
    get size(): number {
        return this.live.size;
    }
}

const hostOf = (api: object): ComponentHost => findHost<ComponentHost>(api, 'next-grid-angular');

/** The editor parameters and its controls. */
export interface AngularCellEditorParams<T extends object> extends Readonly<CellEditorParams<T>> {
    /** Sets the value the grid reads when the edit commits. */
    readonly setValue: (value: unknown) => void;
    /** Commits the edit with the last value given to `setValue` (the initial value without one). */
    readonly commit: () => void;
    /** Cancels the edit. */
    readonly cancel: () => void;
}

function createContainer(document: Document, className: string): HTMLElement {
    const element = document.createElement('div');
    element.className = className;
    return element;
}

/**
 * A component with a `params` input, a decorator input or a signal input. Which parameters the
 * input accepts is not checked: Angular gives no type for what an input can be set to.
 */
type ParamsComponent = Type<{ params: unknown }>;

type RendererFactory<P> = (params: P) => CellRendererInstance<never, P>;

// The same component gives the same factory, so column definitions that call the helper again
// still compare equal and keep their renderers.
const rendererFactories = new WeakMap<Type<unknown>, unknown>();
const pinnedFactories = new WeakMap<Type<unknown>, unknown>();
const editorFactories = new WeakMap<Type<unknown>, unknown>();

function rendererFactory<P extends { readonly api: object; readonly document: Document }>(
    cache: WeakMap<Type<unknown>, unknown>,
    component: Type<unknown>,
): RendererFactory<P> {
    const cached = cache.get(component);
    if (cached) return cached as RendererFactory<P>;
    const factory: RendererFactory<P> = (params) => {
        const host = hostOf(params.api);
        const element = createContainer(params.document, 'next-grid-angular-cell');
        // Created in the zone the grid calls from, outside the Angular zone: a mount costs no
        // change detection beyond its own.
        const ref = host.mount(component, element, params);
        return {
            element,
            update: (next: P): boolean => {
                host.update(ref, next);
                return true;
            },
            destroy: (): void => host.destroy(ref),
        };
    };
    cache.set(component, factory);
    return factory;
}

/**
 * A `cellRenderer` that creates an Angular component in each cell. The component has a `params`
 * input with the renderer parameters, set again when the cell updates.
 */
export function angularCellRenderer<T extends object>(
    component: ParamsComponent,
): (params: Readonly<CellRendererParams<T>>) => CellRendererInstance<T> {
    return rendererFactory(rendererFactories, component) as never;
}

/** A `pinnedCellRenderer` that creates an Angular component in pinned rows and totals. */
export function angularPinnedCellRenderer<T extends object>(
    component: ParamsComponent,
): (
    params: Readonly<PinnedCellRendererParams<T>>,
) => CellRendererInstance<T, PinnedCellRendererParams<T>> {
    return rendererFactory(pinnedFactories, component) as never;
}

/**
 * A `cellEditor` that creates an Angular component. Its `params` input holds the editor
 * parameters and `setValue`, `commit` and `cancel`; the grid reads the last `setValue` on commit.
 * Focus moves to the first element that takes focus. The component is created inside the Angular zone.
 */
export function angularCellEditor<T extends object>(
    component: ParamsComponent,
): (params: Readonly<CellEditorParams<T>>) => CellEditorInstance {
    const cached = editorFactories.get(component);
    if (cached) return cached as (params: Readonly<CellEditorParams<T>>) => CellEditorInstance;
    const factory = (params: Readonly<CellEditorParams<T>>): CellEditorInstance => {
        const host = hostOf(params.api);
        const element = createContainer(params.document, 'next-grid-angular-editor');
        const controls = new EditorControls(params);
        // The grid's own work after a commit or cancel runs outside the zone again.
        const outside = (run: () => void) => (): void => host.zone.runOutsideAngular(run);
        const editorParams: AngularCellEditorParams<T> = {
            ...params,
            setValue: controls.setValue,
            commit: outside(controls.commit),
            cancel: outside(controls.cancel),
        };
        // Inside the zone: an editor's listeners and asynchronous work (validation, lookups) run
        // there in a zone.js application.
        const ref = host.zone.run(() => host.mount(component, element, editorParams));
        return {
            element,
            getValue: () => controls.value,
            start: (): void => controls.start(),
            // `mount` rendered the template.
            focus: (): void => void focusFirst(element),
            destroy: (): void => {
                controls.end();
                host.destroy(ref);
            },
        };
    };
    editorFactories.set(component, factory);
    return factory;
}
