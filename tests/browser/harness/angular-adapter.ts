// Angular compiles the adapter and the fixture components in the page (JIT): see vite.config.ts.
import '@angular/compiler';
import {
    afterNextRender,
    ApplicationRef,
    Component,
    createComponent,
    provideZonelessChangeDetection,
    signal,
    ViewChild,
    type AfterViewInit,
    type ComponentRef,
} from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import type { Grid } from 'next-grid-js/core';
import { NextGrid, OUTPUT_PROPS } from 'next-grid-angular';
import 'next-grid-js/styles.css';
// The prop list the adapter is checked against, from the sources also under `test:package`.
import { EVENT_PROPS, GRID_PROPS } from '../../../packages/next-grid-angular/src/binding.ts';
import * as fixture from './angular-adapter.ts';

/**
 * The Angular adapter (Angular plan A1) on the public entries: `src` by default, the installed
 * archives under `npm run test:package`. A zoneless application; `render` sets inputs the way a
 * parent template would and renders synchronously.
 */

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

export const app: ApplicationRef = await createApplication({
    providers: [provideZonelessChangeDetection()],
});

const container = (): HTMLElement => document.querySelector<HTMLElement>('#app')!;

let ref: ComponentRef<NextGrid<Row>> | null = null;
let inputs: Props = {};
/** Every emission of every output, in order. */
export const events: { output: string; event: unknown }[] = [];

/** A new `<next-grid>` in `#app`, attached to the application but not rendered yet. */
function mount(style: string): ComponentRef<NextGrid<Row>> {
    const host = document.createElement('next-grid');
    host.setAttribute('style', style);
    container().append(host);
    const created = createComponent(NextGrid<Row>, {
        environmentInjector: app.injector,
        hostElement: host,
    });
    for (const output of [...Object.keys(OUTPUT_PROPS), 'gridReady'])
        (
            created.instance as unknown as Record<
                string,
                { subscribe(f: (e: unknown) => void): void }
            >
        )[output].subscribe((event) => events.push({ output, event }));
    app.attachView(created.hostView);
    return created;
}

/** Sets the inputs (absent ones to `undefined`) without rendering. */
export function setInputs(props: Props): void {
    ref ??= mount('display: block; width: 600px; height: 300px');
    for (const key of new Set([...Object.keys(inputs), ...Object.keys(props)]))
        if (inputs[key] !== props[key]) ref.setInput(key, props[key]);
    inputs = props;
}

/** Sets the inputs and renders, so a test can check the DOM right after. */
export function render(props: Props): void {
    setInputs(props);
    app.tick();
}

export function unmount(): void {
    ref?.destroy();
    ref = null;
    inputs = {};
    container().replaceChildren();
}

export const grid = (): Grid<Row> | null => ref?.instance.grid ?? null;

/** Mounts and destroys a component before its first render: no grid may follow. */
export function destroyBeforeRender(): void {
    const created = mount('height: 300px');
    created.setInput('rowData', rows());
    created.destroy();
}

/** The host element's style, with no width or display set by the fixture. */
export function mountStyled(style: string, props: Props): HTMLElement {
    ref = mount(style);
    inputs = {};
    render(props);
    return ref.location.nativeElement as HTMLElement;
}

/** What a parent component saw of the grid, in its order. */
export const parentLog: string[] = [];

@Component({
    selector: 'grid-parent',
    standalone: true,
    imports: [NextGrid],
    template: `<next-grid
        style="height: 240px"
        [columnDefs]="columns"
        [rowData]="data()"
        [getRowId]="rowId"
        (gridReady)="ready($event)"
    />`,
})
class Parent implements AfterViewInit {
    @ViewChild(NextGrid) child?: NextGrid<Row>;
    readonly columns = [
        { colId: 'name', key: 'name' as const, name: 'Name' },
        { colId: 'score', key: 'score' as const, name: 'Score' },
    ];
    readonly data = signal(rows(3));
    readonly rowId = (row: Row): string => row.id;

    constructor() {
        afterNextRender(() =>
            parentLog.push(`parent afterNextRender: grid ${this.child?.grid ? 'set' : 'null'}`),
        );
    }

    ngAfterViewInit(): void {
        parentLog.push(`parent ngAfterViewInit: grid ${this.child?.grid ? 'set' : 'null'}`);
    }

    ready(grid: Grid<Row>): void {
        parentLog.push(`gridReady: same grid ${grid === this.child?.grid}`);
    }
}

let parent: ComponentRef<Parent> | null = null;

/** A parent component with `<next-grid>` in its template. */
export function mountParent(): void {
    const host = document.createElement('grid-parent');
    container().append(host);
    parent = createComponent(Parent, { environmentInjector: app.injector, hostElement: host });
    app.attachView(parent.hostView);
    app.tick();
}

/** Replaces the parent's rows through its signal and renders. */
export function setParentRows(count: number): void {
    parent!.instance.data.set(rows(count));
    app.tick();
}

export function unmountParent(): void {
    parent?.destroy();
    parent = null;
    container().replaceChildren();
}

type Declared = { inputs: string[]; outputs: string[] };

/** The declared inputs and outputs of the component, as Angular compiled them. */
export function declared(): Declared {
    const definition = (NextGrid as unknown as { ɵcmp: { inputs: object; outputs: object } }).ɵcmp;
    return {
        inputs: Object.keys(definition.inputs).sort(),
        outputs: Object.keys(definition.outputs).sort(),
    };
}

/** What they must be: an input per grid option, an output per event plus `gridReady`. */
export function expected(): Declared {
    return {
        inputs: GRID_PROPS.filter((key) => !(key in EVENT_PROPS)).sort(),
        outputs: [...Object.keys(OUTPUT_PROPS), 'gridReady'].sort(),
    };
}

/** The grid event of each output (`gridError` is `error`), against the binding's table. */
export function outputEvents(): Record<string, string> {
    return Object.fromEntries(
        Object.entries(OUTPUT_PROPS).map(([output, prop]) => [output, EVENT_PROPS[prop]!]),
    );
}

declare global {
    interface Window {
        angularAdapter: typeof import('./angular-adapter.ts');
    }
}

window.angularAdapter = fixture;
