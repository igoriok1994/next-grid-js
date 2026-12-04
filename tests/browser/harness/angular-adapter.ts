// Angular compiles the adapter and the fixture components in the page (JIT): see vite.config.ts.
import '@angular/compiler';
import { AsyncPipe } from '@angular/common';
import {
    afterNextRender,
    ApplicationRef,
    ChangeDetectionStrategy,
    Component,
    createComponent,
    inject,
    Injectable,
    Input,
    NgZone,
    provideZoneChangeDetection,
    provideZonelessChangeDetection,
    signal,
    ViewChild,
    type AfterViewInit,
    type ComponentRef,
    type OnDestroy,
} from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import type { Grid } from 'next-grid-js/core';
import { Subject } from 'rxjs';
import {
    angularCellEditor,
    angularCellRenderer,
    NextGrid,
    type AngularCellEditorParams,
} from 'next-grid-angular';
// The output table is internal to the adapter; tests read it from the sources.
import { OUTPUT_PROPS } from '../../../packages/next-grid-angular/src/outputs.ts';
import 'next-grid-js/styles.css';
// The prop list the adapter is checked against, from the sources also under `test:package`.
import { EVENT_PROPS, GRID_PROPS } from '../../../packages/next-grid-angular/src/binding.ts';
import * as fixture from './angular-adapter.ts';

/**
 * The Angular adapter (Angular plan A1, A2) on the public entries: `src` by default, the
 * installed archives under `npm run test:package`. A zoneless application, or with `?zone=1` a
 * zone.js one (the page loads zone.js first); `render` sets inputs the way a parent template
 * would and renders synchronously.
 */

export const zoneMode = new URLSearchParams(location.search).get('zone') === '1';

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
    providers: [
        zoneMode
            ? provideZoneChangeDetection({ eventCoalescing: true })
            : provideZonelessChangeDetection(),
    ],
});

const container = (): HTMLElement => document.querySelector<HTMLElement>('#app')!;

let ref: ComponentRef<NextGrid<Row>> | null = null;
let inputs: Props = {};
/** Every emission of every output, in order. */
export const events: { output: string; event: unknown; inZone: boolean }[] = [];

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
        )[output].subscribe((event) =>
            events.push({ output, event, inZone: NgZone.isInAngularZone() }),
        );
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

/** Live renderer and editor components, and where editors were created. */
export const counts = { renderers: 0, editors: 0, editorsInZone: 0 };

/** Provided by the parent of a grid: renderers and editors must resolve it. */
@Injectable()
class Prefix {
    readonly text = 'P:';
}

/** State a renderer changes and the parent shows. */
@Injectable({ providedIn: 'root' })
export class Clicks {
    /** A plain field: only change detection shows it. */
    plain = 0;
    readonly count = signal(0);
    /** Values a renderer shows through `AsyncPipe`. */
    readonly values = new Subject<string>();
}

@Component({
    selector: 'score-badge',
    imports: [AsyncPipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `<b class="badge">{{ prefix.text }}{{ params.value }}</b
        ><button type="button" class="badge-button" (click)="click()">+</button
        ><i class="async">{{ clicks.values | async }}</i>`,
})
class Badge implements OnDestroy {
    @Input() params!: { value: unknown };
    readonly prefix = inject(Prefix);
    readonly clicks = inject(Clicks);

    constructor() {
        counts.renderers++;
    }

    click(): void {
        this.clicks.plain++;
        this.clicks.count.update((count) => count + 1);
    }

    ngOnDestroy(): void {
        counts.renderers--;
    }
}

@Component({
    selector: 'score-editor',
    template: `<input
            class="score-editor"
            [value]="params.value"
            (input)="params.setValue(+$any($event.target).value)"
            (keydown.F2)="$event.stopPropagation(); params.commit()"
        /><span class="editor-prefix">{{ prefix.text }}</span>`,
})
class ScoreEditor implements OnDestroy {
    @Input() params!: AngularCellEditorParams<Row>;
    readonly prefix = inject(Prefix);

    constructor() {
        counts.editors++;
        if (NgZone.isInAngularZone()) counts.editorsInZone++;
    }

    ngOnDestroy(): void {
        counts.editors--;
    }
}

/** Frames the grid of the renderer parent has rendered. */
export const frames: { cells: number; filled: number }[] = [];

@Component({
    selector: 'renderer-parent',
    imports: [NextGrid],
    providers: [Prefix],
    template: `<p id="plain">{{ clicks.plain }}</p>
        <p id="count">{{ clicks.count() }}</p>
        <next-grid
            style="height: 300px; width: 500px"
            [columnDefs]="columns"
            [rowData]="data"
            [getRowId]="rowId"
            [diagnostics]="diagnostics"
        />`,
})
class RendererParent {
    @ViewChild(NextGrid) child?: NextGrid<Row>;
    readonly clicks = inject(Clicks);
    readonly columns = [
        { colId: 'name', key: 'name' as const, name: 'Name' },
        {
            colId: 'score',
            key: 'score' as const,
            name: 'Score',
            isEditable: true,
            cellRenderer: angularCellRenderer<Row>(Badge),
            cellEditor: angularCellEditor<Row>(ScoreEditor),
        },
    ];
    data = rows(2000);
    readonly rowId = (row: Row): string => row.id;
    readonly diagnostics = {
        // At the end of every grid frame: how many renderer cells have content.
        onFrame: (): void => {
            const cells = [...document.querySelectorAll('#app .next-grid-angular-cell')];
            frames.push({
                cells: cells.length,
                filled: cells.filter((cell) => cell.querySelector('.badge')?.textContent).length,
            });
        },
    };
}

let rendererParent: ComponentRef<RendererParent> | null = null;

/** A parent with component renderers and an editor on `score`, over 2000 rows. */
export function mountRenderers(): void {
    const host = document.createElement('renderer-parent');
    container().append(host);
    rendererParent = createComponent(RendererParent, {
        environmentInjector: app.injector,
        hostElement: host,
    });
    app.attachView(rendererParent.hostView);
    app.tick();
}

export const rendererGrid = (): Grid<Row> | null => rendererParent?.instance.child?.grid ?? null;

export function unmountRenderers(): void {
    rendererParent?.destroy();
    rendererParent = null;
    container().replaceChildren();
}

/** Counts application ticks from now on (`_tick` is what Angular's schedulers call). */
export const ticks = { count: 0 };
const ticking = app as unknown as Record<string, () => void>;
const tickMethod = typeof ticking._tick === 'function' ? '_tick' : 'tick';
const tick = ticking[tickMethod]!.bind(app);
ticking[tickMethod] = (): void => {
    ticks.count++;
    tick();
};

@Component({ selector: 'tick-probe', standalone: true, template: `{{ value() }}` })
class TickProbe {
    readonly value = signal(0);
}
let probe: ComponentRef<TickProbe> | null = null;
/** Work Angular must answer with a tick: the control that shows the counter still counts. */
export function requestTick(): void {
    if (!probe) {
        probe = createComponent(TickProbe, { environmentInjector: app.injector });
        app.attachView(probe.hostView);
    }
    const value = probe.instance.value;
    app.injector.get(NgZone).run(() => setTimeout(() => value.update((count) => count + 1)));
}

@Component({ selector: 'failing-destroy', standalone: true, template: '' })
class FailingDestroy implements OnDestroy {
    @Input() params!: unknown;
    ngOnDestroy(): void {
        throw new Error('destroy failed');
    }
}
const alive = { count: 0 };
@Component({ selector: 'counted-destroy', standalone: true, template: '' })
class CountedDestroy implements OnDestroy {
    @Input() params!: unknown;
    constructor() {
        alive.count++;
    }
    ngOnDestroy(): void {
        alive.count--;
    }
}
/**
 * `ComponentHost.destroyAll` with a component that throws first. The host is internal, so this
 * loads it from the sources: only for source runs.
 */
export async function destroyAllAfterFailure(): Promise<{
    error: string;
    size: number;
    alive: number;
}> {
    const { ComponentHost } = await import('../../../packages/next-grid-angular/src/renderers.ts');
    const host = new ComponentHost(app.injector, app.injector, app, app.injector.get(NgZone));
    for (const component of [FailingDestroy, CountedDestroy, CountedDestroy])
        host.mount(component, document.createElement('div'), {});
    let error = '';
    try {
        host.destroyAll();
    } catch (cause) {
        error = (cause as Error).message;
    }
    return { error, size: host.size, alive: alive.count };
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
