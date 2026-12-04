import {
    afterNextRender,
    ApplicationRef,
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    EnvironmentInjector,
    EventEmitter,
    inject,
    Injector,
    Input,
    NgZone,
    Output,
    type OnChanges,
    type OnDestroy,
} from '@angular/core';
import type { Grid, GridEventMap } from 'next-grid-js/core';
import {
    copyPlain,
    EVENT_PROPS,
    GRID_PROPS,
    GridBinding,
    REFERENCE_PROPS,
    type NextGridOptions,
    type Props,
} from './binding.js';
import { ComponentHost } from './renderers.js';

export type { NextGridOptions } from './binding.js';

/** The type of one grid option, from whichever member of the options union declares it. */
export type NextGridOption<T extends object, K extends string> =
    NextGridOptions<T> extends infer U
        ? U extends unknown
            ? K extends keyof U
                ? U[K]
                : never
            : never
        : never;

type GridProp = (typeof GRID_PROPS)[number];
type EventProp = Extract<GridProp, `on${string}`>;

/**
 * Outputs and the event props they stand for. Angular outputs drop the `on` prefix; the grid's
 * `error` event is `gridError`, because an output named like a DOM event would also receive that
 * DOM event from the host element.
 */
export const OUTPUT_PROPS = {
    sortChanged: 'onSortChanged',
    columnStateChanged: 'onColumnStateChanged',
    filterChanged: 'onFilterChanged',
    paginationChanged: 'onPaginationChanged',
    stateChanged: 'onStateChanged',
    modelUpdated: 'onModelUpdated',
    processingChanged: 'onProcessingChanged',
    focusChanged: 'onFocusChanged',
    selectionChanged: 'onSelectionChanged',
    gridError: 'onError',
    datasourceChanged: 'onDatasourceChanged',
    hierarchyChanged: 'onHierarchyChanged',
    pivotChanged: 'onPivotChanged',
    pinnedRowsChanged: 'onPinnedRowsChanged',
    cellSpansChanged: 'onCellSpansChanged',
} as const satisfies Readonly<Record<string, EventProp>>;

type OutputName = keyof typeof OUTPUT_PROPS;
/** The grid event an output emits: `onSortChanged` emits `sortChanged`. */
type EventOf<O extends OutputName> = (typeof OUTPUT_PROPS)[O] extends `on${infer E}`
    ? GridEventMap[Uncapitalize<E> & keyof GridEventMap]
    : never;

/** Grid options that are inputs: every prop that is not an event. */
const INPUT_PROPS: readonly string[] = GRID_PROPS.filter((key) => !(key in EVENT_PROPS));

/**
 * The grid as a standalone Angular component, `<next-grid>`. Every grid option is an input:
 * inputs with a grid setter update the live grid, the others are read once when it is created
 * and a change logs a warning. Every grid event is an output named without the `on` prefix
 * (`(modelUpdated)`; the `error` event is `(gridError)`), and `(gridReady)` emits the grid once it
 * exists.
 *
 * The grid is created after the first render in the browser, never on the server, and outside the
 * Angular zone: `grid` is `null` until `gridReady`. The host element is a block; give it a height.
 * Destroying the component destroys the grid.
 */
@Component({
    selector: 'next-grid',
    standalone: true,
    template: '',
    styles: [':host { display: block; }'],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NextGrid<T extends object = Record<string, unknown>> implements OnChanges, OnDestroy {
    // Inputs, in the order of `GRID_PROPS`. `NEXT_GRID_INPUTS_COMPLETE` checks the list.
    @Input() modules?: NextGridOption<T, 'modules'>;
    @Input() localeText?: NextGridOption<T, 'localeText'>;
    @Input() columnDefs?: NextGridOption<T, 'columnDefs'>;
    @Input() defaultColDef?: NextGridOption<T, 'defaultColDef'>;
    @Input() columnGroups?: NextGridOption<T, 'columnGroups'>;
    @Input() columnMenu?: NextGridOption<T, 'columnMenu'>;
    @Input() bodyMenu?: NextGridOption<T, 'bodyMenu'>;
    @Input() clipboard?: NextGridOption<T, 'clipboard'>;
    @Input() dataExport?: NextGridOption<T, 'dataExport'>;
    @Input() history?: NextGridOption<T, 'history'>;
    @Input() fill?: NextGridOption<T, 'fill'>;
    @Input() direction?: NextGridOption<T, 'direction'>;
    @Input() theme?: NextGridOption<T, 'theme'>;
    @Input() density?: NextGridOption<T, 'density'>;
    @Input() headerRowHeight?: NextGridOption<T, 'headerRowHeight'>;
    @Input() minCenterWidth?: NextGridOption<T, 'minCenterWidth'>;
    @Input() minBodyHeight?: NextGridOption<T, 'minBodyHeight'>;
    @Input() pinnedRows?: NextGridOption<T, 'pinnedRows'>;
    @Input() pinnedTotals?: NextGridOption<T, 'pinnedTotals'>;
    @Input() cellSpans?: NextGridOption<T, 'cellSpans'>;
    @Input() pivot?: NextGridOption<T, 'pivot'>;
    @Input() pivotColumnLimit?: NextGridOption<T, 'pivotColumnLimit'>;
    @Input() pivotAggregateFunctions?: NextGridOption<T, 'pivotAggregateFunctions'>;
    @Input() pivotValueFormatter?: NextGridOption<T, 'pivotValueFormatter'>;
    @Input() pivotGroupColumn?: NextGridOption<T, 'pivotGroupColumn'>;
    @Input() pivotKeyGetter?: NextGridOption<T, 'pivotKeyGetter'>;
    @Input() rowHeight?: NextGridOption<T, 'rowHeight'>;
    @Input() detail?: NextGridOption<T, 'detail'>;
    @Input() variableRowHeights?: NextGridOption<T, 'variableRowHeights'>;
    @Input() rowHeightBounds?: NextGridOption<T, 'rowHeightBounds'>;
    @Input() getFullWidth?: NextGridOption<T, 'getFullWidth'>;
    @Input() fullWidthRenderer?: NextGridOption<T, 'fullWidthRenderer'>;
    @Input() fullWidthHeight?: NextGridOption<T, 'fullWidthHeight'>;
    @Input() rowOverscan?: NextGridOption<T, 'rowOverscan'>;
    @Input() columnOverscan?: NextGridOption<T, 'columnOverscan'>;
    @Input() ariaLabel?: NextGridOption<T, 'ariaLabel'>;
    @Input() ariaLabelledBy?: NextGridOption<T, 'ariaLabelledBy'>;
    @Input() diagnostics?: NextGridOption<T, 'diagnostics'>;
    @Input() initialState?: NextGridOption<T, 'initialState'>;
    @Input() rowData?: NextGridOption<T, 'rowData'>;
    @Input() rowSource?: NextGridOption<T, 'rowSource'>;
    @Input() rowModelType?: NextGridOption<T, 'rowModelType'>;
    @Input() datasource?: NextGridOption<T, 'datasource'>;
    @Input() viewportDatasource?: NextGridOption<T, 'viewportDatasource'>;
    @Input() remoteOptions?: NextGridOption<T, 'remoteOptions'>;
    @Input() viewportOptions?: NextGridOption<T, 'viewportOptions'>;
    @Input() getRowId?: NextGridOption<T, 'getRowId'>;
    @Input() rowKey?: NextGridOption<T, 'rowKey'>;
    @Input() generateRowId?: NextGridOption<T, 'generateRowId'>;
    @Input() rowSelection?: NextGridOption<T, 'rowSelection'>;
    @Input() cellSelection?: NextGridOption<T, 'cellSelection'>;
    @Input() rowGrouping?: NextGridOption<T, 'rowGrouping'>;
    @Input() treeData?: NextGridOption<T, 'treeData'>;
    @Input() valueColumns?: NextGridOption<T, 'valueColumns'>;
    @Input() aggregateFunctions?: NextGridOption<T, 'aggregateFunctions'>;
    @Input() aggregationScope?: NextGridOption<T, 'aggregationScope'>;
    @Input() groupTotals?: NextGridOption<T, 'groupTotals'>;
    @Input() grandTotal?: NextGridOption<T, 'grandTotal'>;
    @Input() defaultExpandedDepth?: NextGridOption<T, 'defaultExpandedDepth'>;
    @Input() aggregateFormatter?: NextGridOption<T, 'aggregateFormatter'>;

    // Outputs, in the order of `OUTPUT_PROPS`.
    @Output() readonly sortChanged = new EventEmitter<EventOf<'sortChanged'>>();
    @Output() readonly columnStateChanged = new EventEmitter<EventOf<'columnStateChanged'>>();
    @Output() readonly filterChanged = new EventEmitter<EventOf<'filterChanged'>>();
    @Output() readonly paginationChanged = new EventEmitter<EventOf<'paginationChanged'>>();
    @Output() readonly stateChanged = new EventEmitter<EventOf<'stateChanged'>>();
    @Output() readonly modelUpdated = new EventEmitter<EventOf<'modelUpdated'>>();
    @Output() readonly processingChanged = new EventEmitter<EventOf<'processingChanged'>>();
    @Output() readonly focusChanged = new EventEmitter<EventOf<'focusChanged'>>();
    @Output() readonly selectionChanged = new EventEmitter<EventOf<'selectionChanged'>>();
    @Output() readonly gridError = new EventEmitter<EventOf<'gridError'>>();
    @Output() readonly datasourceChanged = new EventEmitter<EventOf<'datasourceChanged'>>();
    @Output() readonly hierarchyChanged = new EventEmitter<EventOf<'hierarchyChanged'>>();
    @Output() readonly pivotChanged = new EventEmitter<EventOf<'pivotChanged'>>();
    @Output() readonly pinnedRowsChanged = new EventEmitter<EventOf<'pinnedRowsChanged'>>();
    @Output() readonly cellSpansChanged = new EventEmitter<EventOf<'cellSpansChanged'>>();
    /** Emits the grid once it exists, after the first render. */
    @Output() readonly gridReady = new EventEmitter<Grid<T>>();

    private readonly element: HTMLElement =
        inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    private readonly zone = inject(NgZone);
    /** Creates the components of cell renderers and editors under this element's injector. */
    private readonly host = new ComponentHost(
        inject(Injector),
        inject(EnvironmentInjector),
        inject(ApplicationRef),
        this.zone,
    );
    private snapshot: Props = {};
    private destroyed = false;
    private readonly binding = new GridBinding<T>(
        'next-grid-angular',
        'for example by recreating the component inside an `@if` or a `@for` with a new track key',
        () => this.snapshot,
    );

    constructor() {
        // Event props call these, outside the zone; an output re-enters the zone only when
        // something listens to it.
        const events: Record<string, (event: unknown) => void> = {};
        for (const [output, prop] of Object.entries(OUTPUT_PROPS)) {
            const emitter = this[output as OutputName] as EventEmitter<unknown>;
            events[prop] = (event): void => {
                if (emitter.observed) this.zone.run(() => emitter.emit(event));
            };
        }
        this.events = events;
        // Runs once in the browser after the first render; never on the server.
        afterNextRender(() => this.create());
    }

    /** The grid with its whole API; `null` before `gridReady` and after destroy. */
    get grid(): Grid<T> | null {
        return this.binding.grid;
    }

    ngOnChanges(): void {
        this.snapshot = this.read();
        // Before the grid exists, the snapshot is all there is to do: creation reads it.
        if (this.binding.grid) this.zone.runOutsideAngular(() => this.binding.update());
    }

    ngOnDestroy(): void {
        this.destroyed = true;
        try {
            this.binding.destroy();
        } finally {
            // Components the grid did not destroy go with it.
            this.host.destroyAll();
        }
    }

    private readonly events: Readonly<Record<string, (event: unknown) => void>>;

    private create(): void {
        if (this.destroyed || this.binding.grid) return;
        this.snapshot = this.read();
        const grid = this.zone.runOutsideAngular(() =>
            this.binding.create(this.element, this.host),
        );
        if (this.gridReady.observed) this.zone.run(() => this.gridReady.emit(grid));
    }

    /** The current inputs with the output callbacks. Values compared by value are copied. */
    private read(): Props {
        const values: Record<string, unknown> = { ...this.events };
        const inputs = this as unknown as Record<string, unknown>;
        for (const key of INPUT_PROPS) {
            const value = inputs[key];
            if (value !== undefined)
                values[key] = REFERENCE_PROPS.has(key) ? value : copyPlain(value);
        }
        return values;
    }
}

type Missing =
    | Exclude<Exclude<GridProp, EventProp>, keyof NextGrid<object>>
    | Exclude<EventProp, (typeof OUTPUT_PROPS)[OutputName]>;
/**
 * Fails to compile when a grid option has no input or a grid event no output. Together with
 * the core's own check, `GRID_PROPS_COMPLETE`, a new grid option needs its input here.
 */
export const NEXT_GRID_INPUTS_COMPLETE: [Missing] extends [never] ? true : Missing = true;
