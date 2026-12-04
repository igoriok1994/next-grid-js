// Angular compiles its fixture components in the page (JIT): see vite.config.ts.
import '@angular/compiler';
import {
    ChangeDetectionStrategy as NgChangeDetection,
    Component as NgComponent,
    createComponent as createNgComponent,
    inject as injectNg,
    InjectionToken,
    Injector,
    Input as NgInput,
    provideZonelessChangeDetection,
    type ApplicationRef,
    type ComponentRef,
    type OnDestroy,
    type OnInit,
} from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import {
    createContext,
    createElement,
    Fragment,
    useContext,
    useEffect,
    type ReactElement,
} from 'react';
import { flushSync as flushReact } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import {
    createApp,
    createSSRApp,
    defineComponent as defineVue,
    h,
    inject,
    isProxy,
    nextTick,
    onMounted,
    onUnmounted,
    reactive,
    shallowRef,
    type App,
    type VNode,
} from 'vue';
import { renderToString as renderVueToString } from 'vue/server-renderer';
import { flushSync as flushSvelte, mount as mountSvelte, unmount as unmountSvelte } from 'svelte';
import { writable, type Writable } from 'svelte/store';
import { Grid, type CellEditorInstance, type CellRendererInstance } from 'next-grid-js/core';
import { NextGrid as ReactGrid, reactCellEditor, reactCellRenderer } from 'next-grid-react';
import { NextGrid as VueGrid, vueCellEditor, vueCellRenderer } from 'next-grid-vue';
import {
    nextGrid,
    svelteCellEditor,
    svelteCellRenderer,
    type NextGridActionOptions,
} from 'next-grid-svelte';
import {
    angularCellEditor,
    angularCellRenderer,
    NextGrid as AngularGrid,
    type AngularCellEditorParams,
} from 'next-grid-angular';
// The output table is internal to the adapter; tests read it from the sources.
import { OUTPUT_PROPS } from '../../../packages/next-grid-angular/src/outputs.ts';
import 'next-grid-js/styles.css';
import { counts, editorControls } from './adapter-counts.ts';
import SvelteBadge from './SvelteBadge.svelte';
import SvelteEditor from './SvelteEditor.svelte';
import SvelteHost from './SvelteHost.svelte';
import SveltePinnedState from './SveltePinnedState.svelte';
import * as fixture from './adapters.ts';

/**
 * One scenario set for vanilla and every adapter (Phase 9 WP6 Stage B): each driver mounts,
 * updates and unmounts a grid in `#app` and supplies a renderer and an editor that render the
 * same markup, so the specs expect the same DOM, state and events from all of them.
 */

export { counts, editorControls };

export interface Row {
    id: string;
    name: string;
    score: number;
}

export const rows = (count = 5, offset = 0): Row[] =>
    Array.from({ length: count }, (_, index) => ({
        id: `r${index}`,
        name: `Name ${index}`,
        score: (index + offset) * 10,
    }));

export type Props = Record<string, unknown>;
type Factory = (params: never) => unknown;

export interface Driver {
    readonly name: string;
    /** A cell renderer rendering `<b class="badge" data-theme>` with the cell value. */
    readonly badge: Factory;
    /** A cell editor: an `input.score-editor` that commits on Enter or, by itself, on F2. */
    readonly editor: Factory;
    mount(props: Props, theme?: string): Promise<void>;
    /** Changes the props of the mounted component; vanilla has none. */
    update(props: Props): Promise<void>;
    unmount(): Promise<void>;
    grid(): Grid<Row> | null;
}

const app = (): HTMLElement => document.querySelector<HTMLElement>('#app')!;
const style = { width: '600px', height: '300px' };

// Leak instrumentation: listeners on window and document, and live observers.
export const live = { listeners: 0, resizeObservers: 0, mutationObservers: 0 };
for (const target of [window, document]) {
    const add = target.addEventListener.bind(target);
    const remove = target.removeEventListener.bind(target);
    const keys = new Set<string>();
    const key = (type: string, listener: unknown, options: unknown): string => {
        const capture =
            typeof options === 'boolean' ? options : !!(options as { capture?: boolean })?.capture;
        return `${type}|${capture}|${listenerId(listener)}`;
    };
    target.addEventListener = (type: string, listener: never, options?: never): void => {
        const id = key(type, listener, options);
        if (listener && !keys.has(id)) {
            keys.add(id);
            live.listeners++;
        }
        add(type, listener, options);
    };
    target.removeEventListener = (type: string, listener: never, options?: never): void => {
        const id = key(type, listener, options);
        if (keys.delete(id)) live.listeners--;
        remove(type, listener, options);
    };
}
const ids = new WeakMap<object, number>();
let nextId = 0;
function listenerId(listener: unknown): number {
    if (!listener || (typeof listener !== 'object' && typeof listener !== 'function')) return -1;
    let id = ids.get(listener as object);
    if (id === undefined) ids.set(listener as object, (id = nextId++));
    return id;
}
for (const [name, field] of [
    ['ResizeObserver', 'resizeObservers'],
    ['MutationObserver', 'mutationObservers'],
] as const) {
    const Native = window[name] as unknown as new (callback: never) => { disconnect(): void };
    class Counted extends Native {
        private counted = false;
        observe(...args: unknown[]): void {
            if (!this.counted) {
                this.counted = true;
                live[field]++;
            }
            (Native.prototype as unknown as { observe(...args: unknown[]): void }).observe.apply(
                this,
                args,
            );
        }
        disconnect(): void {
            if (this.counted) {
                this.counted = false;
                live[field]--;
            }
            super.disconnect();
        }
    }
    (window as unknown as Record<string, unknown>)[name] = Counted;
}

// Vanilla: DOM renderer and editor with the same markup.
let vanillaTheme = 'none';
const vanillaBadge = (params: {
    value: unknown;
    document: Document;
}): CellRendererInstance<Row> => {
    counts.mounted++;
    const element = params.document.createElement('b');
    element.className = 'badge';
    element.dataset.theme = vanillaTheme;
    element.textContent = String(params.value);
    return {
        element,
        update: (next: { value: unknown }): boolean => {
            element.textContent = String(next.value);
            return true;
        },
        destroy: (): void => void counts.unmounted++,
    } as never;
};
const vanillaEditor = (params: {
    value: unknown;
    document: Document;
    api: { commitEditing(value: unknown): unknown };
}): CellEditorInstance => {
    counts.editors++;
    const input = params.document.createElement('input');
    input.className = 'score-editor';
    input.value = String(params.value);
    let value = params.value;
    input.addEventListener('input', () => (value = Number(input.value)));
    input.addEventListener('keydown', (event) => {
        if (event.key === 'F2') {
            event.stopPropagation();
            params.api.commitEditing(value);
        }
    });
    return {
        element: input,
        getValue: () => value,
        focus: () => input.focus(),
        destroy: () => void counts.editors--,
    };
};

let vanillaGrid: Grid<Row> | null = null;
const vanilla: Driver = {
    name: 'vanilla',
    badge: vanillaBadge as Factory,
    editor: vanillaEditor as Factory,
    async mount(props, theme = 'none') {
        vanillaTheme = theme;
        const container = document.createElement('div');
        Object.assign(container.style, style);
        app().append(container);
        vanillaGrid = new Grid<Row>({ ...props, container } as never);
    },
    async update() {
        throw new Error('A vanilla grid has no props to update');
    },
    async unmount() {
        vanillaGrid?.destroy();
        vanillaGrid = null;
        app().replaceChildren();
    },
    grid: () => vanillaGrid,
};

// React.
const ReactTheme = createContext('none');
function ReactBadge({ value }: { value: unknown }): ReactElement {
    const theme = useContext(ReactTheme);
    useEffect(() => {
        counts.mounted++;
        return (): void => void counts.unmounted++;
    }, []);
    return createElement('b', { className: 'badge', 'data-theme': theme }, String(value));
}
function ReactEditor({
    value,
    setValue,
    commit,
    cancel,
}: {
    value: unknown;
    setValue(value: unknown): void;
    commit(): void;
    cancel(): void;
}): ReactElement {
    editorControls.latest = { setValue, commit, cancel };
    useEffect(() => {
        counts.editors++;
        return (): void => void counts.editors--;
    }, []);
    // A hidden input first: focus must skip it.
    return createElement(
        Fragment,
        null,
        createElement('input', { type: 'hidden', name: 'score' }),
        createElement('input', {
            className: 'score-editor',
            defaultValue: String(value),
            onChange: (event: { target: { value: string } }) =>
                setValue(Number(event.target.value)),
            onKeyDown: (event: { key: string; stopPropagation(): void }) => {
                if (event.key === 'F2') {
                    event.stopPropagation();
                    commit();
                }
            },
        }),
    );
}
let reactRoot: Root | null = null;
let reactTheme = 'none';
const reactRef: { current: Grid<Row> | null } = { current: null };
const renderReact = (props: Props): void => {
    flushReact(() =>
        reactRoot!.render(
            createElement(
                ReactTheme.Provider,
                { value: reactTheme },
                createElement(ReactGrid as never, { ...props, style, ref: reactRef }),
            ),
        ),
    );
};
const react: Driver = {
    name: 'react',
    badge: reactCellRenderer(ReactBadge as never) as Factory,
    editor: reactCellEditor(ReactEditor as never) as Factory,
    async mount(props, theme = 'none') {
        reactTheme = theme;
        reactRoot = createRoot(app());
        renderReact(props);
    },
    async update(props) {
        renderReact(props);
    },
    async unmount() {
        flushReact(() => reactRoot?.unmount());
        reactRoot = null;
    },
    grid: () => reactRef.current,
};

// Vue.
const VueBadge = defineVue({
    props: ['params'],
    setup(props) {
        const theme = inject('theme', 'none');
        onMounted(() => void counts.mounted++);
        onUnmounted(() => void counts.unmounted++);
        return (): VNode =>
            h('b', { class: 'badge', 'data-theme': theme }, String(props.params.value));
    },
});
const VueEditor = defineVue({
    props: ['params'],
    setup(props) {
        editorControls.latest = props.params;
        onMounted(() => void counts.editors++);
        onUnmounted(() => void counts.editors--);
        return (): VNode[] => [
            h('input', { type: 'hidden', name: 'score' }),
            h('input', {
                class: 'score-editor',
                value: String(props.params.value),
                onInput: (event: Event) =>
                    props.params.setValue(Number((event.target as HTMLInputElement).value)),
                onKeydown: (event: KeyboardEvent) => {
                    if (event.key === 'F2') {
                        event.stopPropagation();
                        props.params.commit();
                    }
                },
            }),
        ];
    },
});
let vueApp: App | null = null;
const vueProps = shallowRef<Props>({});
let vueExposed: { grid: Grid<Row> | null } | null = null;
const vue: Driver = {
    name: 'vue',
    badge: vueCellRenderer(VueBadge) as Factory,
    editor: vueCellEditor(VueEditor) as Factory,
    async mount(props, theme = 'none') {
        vueProps.value = props;
        vueApp = createApp({
            setup() {
                return (): VNode =>
                    h(VueGrid as never, {
                        ...vueProps.value,
                        style,
                        ref: (exposed: unknown) => {
                            vueExposed = exposed as typeof vueExposed;
                        },
                    });
            },
        });
        vueApp.provide('theme', theme);
        vueApp.mount(app());
        await nextTick();
    },
    async update(props) {
        vueProps.value = props;
        await nextTick();
    },
    async unmount() {
        vueApp?.unmount();
        vueApp = null;
        await nextTick();
    },
    grid: () => vueExposed?.grid ?? null,
};

// Svelte: the action inside a component, as an application uses it.
let svelteHost: object | null = null;
let svelteOptions: Writable<Props> | null = null;
let svelteGrid: Grid<Row> | null = null;
const svelte: Driver = {
    name: 'svelte',
    badge: svelteCellRenderer(SvelteBadge as never) as Factory,
    editor: svelteCellEditor(SvelteEditor as never) as Factory,
    async mount(props, theme = 'none') {
        svelteOptions = writable(props);
        svelteHost = mountSvelte(SvelteHost, {
            target: app(),
            props: {
                options: svelteOptions as never,
                onGrid: (grid: unknown) => (svelteGrid = grid as Grid<Row> | null),
            },
            context: new Map([['theme', theme]]),
        });
        flushSvelte();
    },
    async update(props) {
        svelteOptions!.set(props);
        flushSvelte();
    },
    async unmount() {
        if (svelteHost) await unmountSvelte(svelteHost);
        svelteHost = null;
        flushSvelte();
    },
    grid: () => svelteGrid,
};

// Angular: a zoneless application; inputs are set as a parent template would, and outputs call
// the `on*` props of the latest update.
const NG_THEME = new InjectionToken<string>('theme');

@NgComponent({
    selector: 'adapter-badge',
    changeDetection: NgChangeDetection.OnPush,
    template: '<b class="badge" [attr.data-theme]="theme">{{ params.value }}</b>',
})
class AngularBadge implements OnInit, OnDestroy {
    @NgInput() params!: { value: unknown };
    readonly theme = injectNg(NG_THEME, { optional: true }) ?? 'none';

    ngOnInit(): void {
        counts.mounted++;
    }

    ngOnDestroy(): void {
        counts.unmounted++;
    }
}

@NgComponent({
    selector: 'adapter-editor',
    template: `<input type="hidden" name="score" /><input
        class="score-editor"
        [value]="'' + params.value"
        (input)="params.setValue(+$any($event.target).value)"
        (keydown.F2)="$event.stopPropagation(); params.commit()"
    />`,
})
class AngularEditor implements OnInit, OnDestroy {
    @NgInput() params!: AngularCellEditorParams<Row>;

    ngOnInit(): void {
        editorControls.latest = this.params;
        counts.editors++;
    }

    ngOnDestroy(): void {
        counts.editors--;
    }
}

let ngApp: ApplicationRef | null = null;
let ngRef: ComponentRef<AngularGrid<Row>> | null = null;
let ngProps: Props = {};
const ngInputs = (props: Props): Props =>
    Object.fromEntries(Object.entries(props).filter(([key]) => !/^on[A-Z]/.test(key)));
function setNgInputs(previous: Props, next: Props): void {
    const [before, after] = [ngInputs(previous), ngInputs(next)];
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)]))
        if (before[key] !== after[key]) ngRef!.setInput(key, after[key]);
}
const angular: Driver = {
    name: 'angular',
    badge: angularCellRenderer(AngularBadge) as Factory,
    editor: angularCellEditor(AngularEditor) as Factory,
    async mount(props, theme = 'none') {
        ngApp ??= await createApplication({ providers: [provideZonelessChangeDetection()] });
        const host = document.createElement('next-grid');
        Object.assign(host.style, style);
        app().append(host);
        ngRef = createNgComponent(AngularGrid<Row>, {
            environmentInjector: ngApp.injector,
            elementInjector: Injector.create({
                providers: [{ provide: NG_THEME, useValue: theme }],
            }),
            hostElement: host,
        });
        const instance = ngRef.instance as unknown as Record<
            string,
            { subscribe(next: (event: unknown) => void): void }
        >;
        for (const [output, prop] of Object.entries(OUTPUT_PROPS))
            instance[output]!.subscribe((event) => {
                const callback = ngProps[prop];
                if (typeof callback === 'function') callback(event);
            });
        ngProps = {};
        setNgInputs({}, props);
        ngProps = props;
        ngApp.attachView(ngRef.hostView);
        // The first render creates the grid (`afterNextRender`).
        ngApp.tick();
    },
    async update(props) {
        setNgInputs(ngProps, props);
        ngProps = props;
        ngApp!.tick();
    },
    async unmount() {
        ngRef?.destroy();
        ngRef = null;
        ngProps = {};
        app().replaceChildren();
    },
    grid: () => ngRef?.instance.grid ?? null,
};

export const drivers: Readonly<Record<string, Driver>> = { vanilla, react, vue, svelte, angular };

/**
 * Renders a Vue `NextGrid` to a string as a server would, puts the markup in `#app` and hydrates
 * it; the vue driver's `grid()` and `unmount()` then apply.
 */
export async function hydrateVue(props: Props): Promise<string> {
    const make = (): App =>
        createSSRApp({
            setup: () => (): VNode =>
                h(VueGrid as never, {
                    ...props,
                    style,
                    ref: (exposed: unknown) => {
                        vueExposed = exposed as typeof vueExposed;
                    },
                }),
        });
    const html = await renderVueToString(make());
    app().innerHTML = html;
    vueApp = make();
    vueApp.mount(app());
    await nextTick();
    return html;
}

/**
 * Runs the Svelte action with an `onGrid` that throws, as Svelte would: it gets no `destroy`
 * back. Returns the error and the grid markup left in the element.
 */
/** Whether a reactive array inside a plain `pinnedRows` literal reaches the grid as a proxy. */
export async function vueNestedReactive(): Promise<boolean> {
    const state = reactive({ top: [{ id: 'p', data: { id: 'p', name: 'Pin', score: 1 } }] });
    let exposed: { grid: Grid<Row> | null } | null = null;
    const vueNested = createApp({
        setup() {
            return (): VNode =>
                h(VueGrid as never, {
                    columnDefs: [{ colId: 'name', key: 'name' }],
                    rowData: rows(2),
                    getRowId: (row: Row) => row.id,
                    pinnedRows: { top: state.top },
                    style,
                    ref: (value: unknown) => {
                        exposed = value as typeof exposed;
                    },
                });
        },
    });
    vueNested.mount(app());
    await nextTick();
    const grid = (exposed as { grid: Grid<Row> | null } | null)?.grid;
    const pins = grid?.getPinnedRows('top') ?? [];
    const proxied = pins.length !== 1 || isProxy(pins[0]) || isProxy(pins[0]!.data);
    vueNested.unmount();
    return proxied;
}

/**
 * Pinned rows changed in place in reactive state: a push into the array, and a new array set on
 * the object passed as the prop. Returns the pinned row counts the grid holds after each.
 */
export async function vueMutatedReactive(): Promise<number[]> {
    const pinned = reactive({ top: [] as { id: string; data: Row }[] });
    let exposed: { grid: Grid<Row> | null } | null = null;
    const vueMutated = createApp({
        setup() {
            return (): VNode =>
                h(VueGrid as never, {
                    columnDefs: [{ colId: 'name', key: 'name' }],
                    rowData: rows(2),
                    getRowId: (row: Row) => row.id,
                    pinnedRows: pinned,
                    style,
                    ref: (value: unknown) => {
                        exposed = value as typeof exposed;
                    },
                });
        },
    });
    vueMutated.mount(app());
    await nextTick();
    const grid = (): Grid<Row> | null | undefined =>
        (exposed as { grid: Grid<Row> | null } | null)?.grid;
    const counts: number[] = [];
    pinned.top.push({ id: 'p1', data: { id: 'p1', name: 'One', score: 1 } });
    await nextTick();
    counts.push(grid()?.getPinnedRows('top').length ?? -1);
    pinned.top = [
        { id: 'p1', data: { id: 'p1', name: 'One', score: 1 } },
        { id: 'p2', data: { id: 'p2', name: 'Two', score: 2 } },
    ];
    await nextTick();
    counts.push(grid()?.getPinnedRows('top').length ?? -1);
    vueMutated.unmount();
    return counts;
}

/** `vueMutatedReactive` for Svelte: pinned rows in deep `$state`, changed in place. */
export function svelteMutatedState(): number[] {
    let grid: Grid<Row> | null = null;
    let controls: { push(row: unknown): void; replace(rows: unknown[]): void } | null = null;
    const host = mountSvelte(SveltePinnedState, {
        target: app(),
        props: {
            grid: {
                columnDefs: [{ colId: 'name', key: 'name' }],
                rowData: rows(2),
                getRowId: (row: Row) => row.id,
                onGrid: (value: unknown) => (grid = value as Grid<Row> | null),
            },
            onReady: (value: typeof controls) => (controls = value),
        },
    });
    flushSvelte();
    const counts: number[] = [];
    controls!.push({ id: 'p1', data: { id: 'p1', name: 'One', score: 1 } });
    flushSvelte();
    counts.push((grid as Grid<Row> | null)?.getPinnedRows('top').length ?? -1);
    controls!.replace([
        { id: 'p1', data: { id: 'p1', name: 'One', score: 1 } },
        { id: 'p2', data: { id: 'p2', name: 'Two', score: 2 } },
    ]);
    flushSvelte();
    counts.push((grid as Grid<Row> | null)?.getPinnedRows('top').length ?? -1);
    unmountSvelte(host);
    return counts;
}

/** The calls of a callback ref over three renders and the unmount: the grid stays the same. */
export function reactCallbackRef(): string[] {
    const calls: string[] = [];
    const root = createRoot(app());
    const ref = (grid: Grid<Row> | null): void => void calls.push(grid ? 'grid' : 'null');
    for (const count of [1, 2, 3])
        flushReact(() =>
            root.render(
                createElement(ReactGrid as never, {
                    columnDefs: [{ colId: 'name', key: 'name' }],
                    rowData: rows(count),
                    getRowId: (row: Row) => row.id,
                    style,
                    ref,
                }),
            ),
        );
    flushReact(() => root.unmount());
    return calls;
}

export function svelteActionWithThrowingOnGrid(): { error: string; gridsLeft: number } {
    const node = document.createElement('div');
    Object.assign(node.style, style);
    app().append(node);
    let error = '';
    try {
        nextGrid<Row>(node, {
            columnDefs: [{ colId: 'name', key: 'name' }],
            rowData: rows(3),
            onGrid: (grid) => {
                if (grid) throw new Error('onGrid failed');
            },
        });
    } catch (thrown) {
        error = (thrown as Error).message;
    }
    const gridsLeft = node.querySelectorAll('.grid-container').length;
    node.remove();
    return { error, gridsLeft };
}

/**
 * Mounts the Svelte action with one `onGrid`, updates it with another and destroys it. Returns
 * what each callback received.
 */
export function svelteActionWithReplacedOnGrid(): { first: string[]; second: string[] } {
    const node = document.createElement('div');
    Object.assign(node.style, style);
    app().append(node);
    const first: string[] = [];
    const second: string[] = [];
    const options = (log: string[]): NextGridActionOptions<Row> => ({
        columnDefs: [{ colId: 'name', key: 'name' }],
        rowData: rows(3),
        onGrid: (grid): void => {
            log.push(grid ? 'grid' : 'null');
        },
    });
    const action = nextGrid<Row>(node, options(first));
    action.update(options(second));
    action.destroy();
    node.remove();
    return { first, second };
}

/**
 * Mounts and destroys the Svelte action with an `onGrid` getter that returns a new callback on
 * each read. Returns how often it was read and what each callback received.
 */
export function svelteActionWithOnGridGetter(): { reads: number; received: string[][] } {
    const node = document.createElement('div');
    Object.assign(node.style, style);
    app().append(node);
    const received: string[][] = [];
    const options = {
        columnDefs: [{ colId: 'name', key: 'name' }],
        rowData: rows(3),
        get onGrid(): (grid: unknown) => void {
            const log: string[] = [];
            received.push(log);
            return (grid): void => {
                log.push(grid ? 'grid' : 'null');
            };
        },
    } as NextGridActionOptions<Row>;
    nextGrid<Row>(node, options).destroy();
    node.remove();
    return { reads: received.length, received };
}

/** Waits for the frameworks' pending renders. */
export async function settle(): Promise<void> {
    await nextTick();
    flushSvelte();
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
}

declare global {
    interface Window {
        adapters: typeof import('./adapters.ts');
    }
}

window.adapters = fixture;
