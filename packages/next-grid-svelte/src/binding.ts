// Framework-neutral binding of a grid to component props. The React, Vue and Svelte adapters
// keep identical copies of this file (tests/adapter-binding.test.ts checks it).
import { Grid, type GridEventMap, type GridOptions } from 'next-grid-js/core';

/** `Omit` per member: `GridOptions` is a union of mutually exclusive option sets. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Grid options without `container`: the adapter supplies the element the grid mounts in. */
export type NextGridOptions<T extends object> = DistributiveOmit<GridOptions<T>, 'container'>;

/** Every grid option, for frameworks that declare their props at runtime. */
export const GRID_PROPS = [
    'modules',
    'localeText',
    'columnDefs',
    'defaultColDef',
    'columnGroups',
    'columnMenu',
    'bodyMenu',
    'clipboard',
    'dataExport',
    'history',
    'fill',
    'direction',
    'theme',
    'density',
    'headerRowHeight',
    'minCenterWidth',
    'minBodyHeight',
    'pinnedRows',
    'pinnedTotals',
    'cellSpans',
    'pivot',
    'pivotColumnLimit',
    'pivotAggregateFunctions',
    'pivotValueFormatter',
    'pivotGroupColumn',
    'pivotKeyGetter',
    'rowHeight',
    'detail',
    'variableRowHeights',
    'rowHeightBounds',
    'getFullWidth',
    'fullWidthRenderer',
    'fullWidthHeight',
    'rowOverscan',
    'columnOverscan',
    'ariaLabel',
    'ariaLabelledBy',
    'diagnostics',
    'initialState',
    'onSortChanged',
    'onColumnStateChanged',
    'onFilterChanged',
    'onPaginationChanged',
    'onStateChanged',
    'onModelUpdated',
    'onProcessingChanged',
    'onFocusChanged',
    'onSelectionChanged',
    'onError',
    'onDatasourceChanged',
    'onHierarchyChanged',
    'onPivotChanged',
    'onPinnedRowsChanged',
    'onCellSpansChanged',
    'rowData',
    'rowSource',
    'rowModelType',
    'datasource',
    'viewportDatasource',
    'remoteOptions',
    'viewportOptions',
    'getRowId',
    'rowKey',
    'generateRowId',
    'rowSelection',
    'cellSelection',
    'rowGrouping',
    'treeData',
    'valueColumns',
    'aggregateFunctions',
    'aggregationScope',
    'groupTotals',
    'grandTotal',
    'defaultExpandedDepth',
    'aggregateFormatter',
] as const;

type OptionKey<U> = U extends unknown ? keyof U : never;
type MissingProp = Exclude<OptionKey<NextGridOptions<object>>, (typeof GRID_PROPS)[number]>;
/** Fails to compile when the core gains an option that `GRID_PROPS` does not list. */
export const GRID_PROPS_COMPLETE: [MissingProp] extends [never] ? true : MissingProp = true;

export type Props = Readonly<Record<string, unknown>>;
type Listener = (event: unknown) => void;
type Callback = (...args: unknown[]) => unknown;

declare const process: { readonly env: Readonly<Record<string, string | undefined>> } | undefined;

const isDevelopment = (): boolean =>
    typeof process === 'undefined' || process.env.NODE_ENV !== 'production';

/** Props of the element the grid mounts in, not of the grid. */
export const ELEMENT_PROPS: ReadonlySet<string> = new Set(['className', 'class', 'style', 'id']);

/** Event props and the grid events they listen to. */
export const EVENT_PROPS: Readonly<Record<string, keyof GridEventMap>> = Object.freeze({
    onSortChanged: 'sortChanged',
    onColumnStateChanged: 'columnStateChanged',
    onFilterChanged: 'filterChanged',
    onPaginationChanged: 'paginationChanged',
    onStateChanged: 'stateChanged',
    onModelUpdated: 'modelUpdated',
    onProcessingChanged: 'processingChanged',
    onFocusChanged: 'focusChanged',
    onSelectionChanged: 'selectionChanged',
    onError: 'error',
    onDatasourceChanged: 'datasourceChanged',
    onHierarchyChanged: 'hierarchyChanged',
    onPivotChanged: 'pivotChanged',
    onPinnedRowsChanged: 'pinnedRowsChanged',
    onCellSpansChanged: 'cellSpansChanged',
});

const COLUMN_PROPS = ['columnDefs', 'columnGroups', 'defaultColDef'] as const;
const HIERARCHY_PROPS = [
    'rowGrouping',
    'treeData',
    'valueColumns',
    'aggregateFunctions',
    'aggregationScope',
    'groupTotals',
    'grandTotal',
    'defaultExpandedDepth',
    'aggregateFormatter',
] as const;
const DATA_PROPS = ['rowData', 'rowSource', 'datasource', 'viewportDatasource'] as const;
const RUNTIME_PROPS = new Set<string>([
    ...COLUMN_PROPS,
    ...HIERARCHY_PROPS,
    ...DATA_PROPS,
    'pinnedRows',
    'pinnedTotals',
    'cellSpans',
    'pivot',
    'pivotColumnLimit',
    'theme',
    // Read once, like the core's own option.
    'initialState',
]);

/**
 * Plain data compares by value, so inline literals (`pivot={{ ... }}`) are no change. Functions,
 * class instances and arrays of rows compare by reference.
 */
export function sameValue(a: unknown, b: unknown, depth = 0): boolean {
    if (Object.is(a, b)) return true;
    if (depth > 8 || typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
    if (Array.isArray(a)) {
        if (!Array.isArray(b) || a.length !== b.length) return false;
        return a.every((item, index) => sameValue(item, b[index], depth + 1));
    }
    const proto = Object.getPrototypeOf(a);
    if ((proto !== Object.prototype && proto !== null) || Object.getPrototypeOf(b) !== proto)
        return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every(
        (key) =>
            Object.prototype.hasOwnProperty.call(b, key) &&
            sameValue(
                (a as Record<string, unknown>)[key],
                (b as Record<string, unknown>)[key],
                depth + 1,
            ),
    );
}

function dataMode(props: Props): string {
    if (typeof props.rowModelType === 'string') return props.rowModelType;
    return props.rowSource !== undefined ? 'source' : 'client';
}

function columnIds(defs: unknown): Set<string> {
    const ids = new Set<string>();
    if (Array.isArray(defs))
        for (const def of defs as { colId?: string; key?: string }[]) {
            const id = def?.colId ?? def?.key;
            if (typeof id === 'string') ids.add(id);
        }
    return ids;
}

const changed = (previous: Props, next: Props, keys: readonly string[]): boolean =>
    keys.some((key) => !sameValue(previous[key], next[key]));

/**
 * Sends the props that changed between two renders to the grid's setters. Props without a
 * setter are reported to `warn` and otherwise ignored: changing them needs a remount.
 */
export function applyProps<T extends object>(
    grid: Grid<T>,
    previous: Props,
    next: Props,
    warn: (prop: string) => void,
): void {
    if (previous === next) return;
    const api = grid as unknown as Record<string, Callback>;
    const updates: (() => void)[] = [];

    // Data: the source kind is fixed at construction.
    if (dataMode(previous) !== dataMode(next))
        warn(next.rowModelType !== previous.rowModelType ? 'rowModelType' : 'rowSource');
    else
        updates.push(() => {
            if (next.rowData !== previous.rowData) api.setRowData(next.rowData ?? []);
            if (next.rowSource !== previous.rowSource && next.rowSource !== undefined)
                api.setRowSource(next.rowSource);
            if (next.datasource !== previous.datasource && next.datasource !== undefined)
                api.setRemoteDatasource(next.datasource);
            if (
                next.viewportDatasource !== previous.viewportDatasource &&
                next.viewportDatasource !== undefined
            )
                api.setViewportDatasource(next.viewportDatasource);
        });

    // Configuration that names columns: applied before columns are removed, after they are added.
    const configuration: (() => void)[] = [];
    if (changed(previous, next, HIERARCHY_PROPS))
        configuration.push(() => {
            if (next.rowGrouping === undefined && next.treeData === undefined)
                api.setHierarchyOptions(false);
            else
                api.setHierarchyOptions(
                    Object.fromEntries(
                        HIERARCHY_PROPS.filter((key) => next[key] !== undefined).map((key) => [
                            key,
                            next[key],
                        ]),
                    ),
                );
        });
    if (!sameValue(previous.pivot, next.pivot))
        configuration.push(() => api.setPivot(next.pivot ?? false));
    if (!sameValue(previous.cellSpans, next.cellSpans))
        configuration.push(() => api.setCellSpans(next.cellSpans ?? []));

    const columns: (() => void)[] = [];
    if (
        next.columnDefs !== previous.columnDefs ||
        !sameValue(previous.columnGroups, next.columnGroups) ||
        !sameValue(previous.defaultColDef, next.defaultColDef)
    )
        columns.push(() => {
            const options: Record<string, unknown> = {};
            if (!sameValue(previous.columnGroups, next.columnGroups))
                options.columnGroups = next.columnGroups ?? [];
            if (!sameValue(previous.defaultColDef, next.defaultColDef))
                options.defaultColDef = next.defaultColDef ?? {};
            api.setColumnDefs(next.columnDefs, options);
        });
    const kept = columnIds(next.columnDefs);
    const removes = [...columnIds(previous.columnDefs)].some((id) => !kept.has(id));
    updates.push(...(removes ? [...configuration, ...columns] : [...columns, ...configuration]));

    if (!sameValue(previous.pinnedRows, next.pinnedRows))
        updates.push(() => {
            const rows = (next.pinnedRows ?? {}) as { top?: unknown; bottom?: unknown };
            api.setPinnedRows('top', rows.top ?? []);
            api.setPinnedRows('bottom', rows.bottom ?? []);
        });
    if (!sameValue(previous.pinnedTotals, next.pinnedTotals))
        updates.push(() => api.setPinnedTotals(next.pinnedTotals ?? false));
    if (next.pivotColumnLimit !== previous.pivotColumnLimit && next.pivotColumnLimit !== undefined)
        updates.push(() => api.setPivotColumnLimit(next.pivotColumnLimit));
    if (next.theme !== previous.theme) updates.push(() => api.setTheme(next.theme ?? 'auto'));

    for (const key of new Set([...Object.keys(previous), ...Object.keys(next)]))
        if (
            !RUNTIME_PROPS.has(key) &&
            !ELEMENT_PROPS.has(key) &&
            !(key in EVENT_PROPS) &&
            key !== 'rowModelType' &&
            !(typeof previous[key] === 'function' && typeof next[key] === 'function') &&
            !sameValue(previous[key], next[key])
        )
            warn(key);

    for (const update of updates) update();
}

/*
 * Renderer and editor factories find the host of the component that created their grid. A
 * factory can run inside the `Grid` constructor, before the component knows its grid, so the
 * constructing host is the fallback.
 */
const hosts = new WeakMap<object, object>();
let constructing: object | null = null;

export function hostOf<H extends object>(api: object, adapter: string): H {
    const host = hosts.get(api) ?? constructing;
    if (!host)
        throw new Error(
            `${adapter} cell renderers and editors need a grid created by its component`,
        );
    hosts.set(api, host);
    return host as H;
}

/**
 * One grid bound to the props of one component instance. The component calls `create` when its
 * element is mounted, `update` after every later render and `destroy` when it unmounts.
 */
export class GridBinding<T extends object> {
    private current: Grid<T> | null = null;
    private applied: Props | null = null;
    private readonly listening = new Set<string>();
    private readonly warned = new Set<string>();

    /**
     * @param adapter The package name used in warnings.
     * @param remount How an application remounts the grid in this framework.
     * @param read The latest props: event and callback wrappers read them when called.
     */
    constructor(
        private readonly adapter: string,
        private readonly remount: string,
        private readonly read: () => Props,
    ) {}

    get grid(): Grid<T> | null {
        return this.current;
    }

    create(container: HTMLElement, host: object): Grid<T> {
        if (this.current) throw new Error('The grid already exists');
        const props = this.read();
        const options: Record<string, unknown> = {};
        this.listening.clear();
        for (const [key, value] of Object.entries(props)) {
            if (ELEMENT_PROPS.has(key) || value === undefined) continue;
            if (key in EVENT_PROPS) {
                if (typeof value === 'function') {
                    options[key] = this.listener(key);
                    this.listening.add(key);
                }
                continue;
            }
            // Callbacks read at construction (`getRowId`, `getFullWidth`, …) call the latest
            // prop, so an inline function is no change.
            options[key] =
                typeof value === 'function' ? this.callback(key, value as Callback) : value;
        }
        options.container = container;
        const previous = constructing;
        constructing = host;
        let grid: Grid<T>;
        try {
            grid = new Grid<T>(options as unknown as GridOptions<T>);
        } finally {
            constructing = previous;
        }
        hosts.set(grid, host);
        this.current = grid;
        this.applied = props;
        return grid;
    }

    update(): void {
        const grid = this.current;
        const previous = this.applied;
        if (!grid || !previous) return;
        const next = this.read();
        for (const [prop, type] of Object.entries(EVENT_PROPS))
            if (typeof next[prop] === 'function' && !this.listening.has(prop)) {
                grid.addEventListener(type, this.listener(prop) as never);
                this.listening.add(prop);
            }
        this.applied = next;
        applyProps(grid, previous, next, (prop) => this.warn(prop));
    }

    destroy(): void {
        const grid = this.current;
        this.current = null;
        this.applied = null;
        grid?.destroy();
    }

    private listener(prop: string): Listener {
        return (event) => {
            const callback = this.read()[prop];
            if (typeof callback === 'function') (callback as Listener)(event);
        };
    }

    private callback(prop: string, initial: Callback): Callback {
        return (...args) => {
            const latest = this.read()[prop];
            return (typeof latest === 'function' ? (latest as Callback) : initial)(...args);
        };
    }

    private warn(prop: string): void {
        if (!isDevelopment() || this.warned.has(prop)) return;
        this.warned.add(prop);
        console.warn(
            `${this.adapter}: "${prop}" is read when the grid is created and this change is ignored. ` +
                `Remount the grid (${this.remount}) to apply it.`,
        );
    }
}
