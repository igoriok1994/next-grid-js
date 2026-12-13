// Framework-neutral binding of a grid to component props. The React, Vue, Svelte and Angular
// adapters keep identical copies of this file (tests/adapter-binding.test.ts checks it).
import {
    Grid,
    type CellEditorParams,
    type GridDensity,
    type GridEventMap,
    type GridOptions,
    type GridReorderHandleMode,
} from 'next-grid-js/core';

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
    'reorderHandle',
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

declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

/**
 * Bundlers replace `process.env.NODE_ENV` with its value. Without them a browser has no
 * `process`, and the reference throws: that is development.
 */
const isDevelopment = (): boolean => {
    try {
        return process.env.NODE_ENV !== 'production';
    } catch {
        return true;
    }
};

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
/** Runtime options whose functions call the latest prop, like options read at creation. */
const LATEST_RUNTIME_PROPS: ReadonlySet<string> = new Set(HIERARCHY_PROPS);
const DATA_PROPS = ['rowData', 'rowSource', 'datasource', 'viewportDatasource'] as const;
/** Stands in for a size the grid has taken but not laid out yet; see `applyProps`. */
const PENDING: unknown = Object.freeze({});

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
    'density',
    'reorderHandle',
    'rowHeight',
    'headerRowHeight',
    // Read once, like the core's own option.
    'initialState',
]);

/**
 * Options read at creation whose functions the binding does not wrap: `modules` and
 * `initialState` are data for the constructor, and the grid keeps texts it resolved through a
 * `localeText` function, so a new function needs a remount like a new dictionary.
 */
const UNWRAPPED_PROPS: ReadonlySet<string> = new Set(['modules', 'initialState', 'localeText']);

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
};

function containsFunction(value: unknown, depth = 0): boolean {
    if (typeof value === 'function') return true;
    if (depth > 8) return false;
    if (Array.isArray(value)) return value.some((item) => containsFunction(item, depth + 1));
    return (
        isPlainObject(value) &&
        Object.values(value).some((item) => containsFunction(item, depth + 1))
    );
}

/**
 * Plain data compares by value, so inline literals (`pivot={{ ... }}`) are no change. Functions,
 * class instances and arrays of rows compare by reference; with `functions`, any two functions
 * match (the binding calls the latest one).
 */
export function sameValue(a: unknown, b: unknown, depth = 0, functions = false): boolean {
    if (Object.is(a, b)) return true;
    if (functions && typeof a === 'function' && typeof b === 'function') return true;
    if (depth > 8 || typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
    if (Array.isArray(a)) {
        if (!Array.isArray(b) || a.length !== b.length) return false;
        return a.every((item, index) => sameValue(item, b[index], depth + 1, functions));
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
                functions,
            ),
    );
}

/** Props compared by reference: the column definitions and the data. */
export const REFERENCE_PROPS: ReadonlySet<string> = new Set(['columnDefs', ...DATA_PROPS]);

/**
 * A copy of the plain objects and arrays in a prop value, down to the depth `sameValue`
 * compares, so a change the application later makes in place (`state.pinned.top.push(row)`) is a
 * change against this copy. Frozen values, functions and class instances stay as they are.
 * `unwrap` removes a framework proxy from each value first.
 */
export function copyPlain(
    value: unknown,
    unwrap: (value: unknown) => unknown = (item) => item,
    depth = 0,
): unknown {
    const plain = unwrap(value);
    if (depth > 8 || typeof plain !== 'object' || plain === null || Object.isFrozen(plain))
        return plain;
    if (Array.isArray(plain)) return plain.map((item) => copyPlain(item, unwrap, depth + 1));
    if (!isPlainObject(plain)) return plain;
    return Object.fromEntries(
        Object.entries(plain).map(([key, item]) => [key, copyPlain(item, unwrap, depth + 1)]),
    );
}

function dataMode(props: Props): string {
    if (typeof props.rowModelType === 'string') return props.rowModelType;
    return props.rowSource !== undefined ? 'source' : 'client';
}

/** The column ids in their order. */
function columnIds(defs: unknown): string[] {
    const ids: string[] = [];
    if (Array.isArray(defs))
        for (const def of defs as { colId?: string; key?: string }[]) {
            const id = def?.colId ?? def?.key;
            if (typeof id === 'string') ids.push(id);
        }
    return ids;
}

const changed = (
    previous: Props,
    next: Props,
    keys: readonly string[],
    functions = false,
): boolean => keys.some((key) => !sameValue(previous[key], next[key], 0, functions));

const PINNED_AREAS = ['top', 'bottom'] as const;

/** The core's pivot column limit when the option is absent. */
const DEFAULT_PIVOT_COLUMN_LIMIT = 256;

/** One setter call and the props it applies. */
interface Update {
    readonly props: readonly string[];
    readonly run: () => void;
    /** Checked after `run`: the grid took the value but does not use it yet. It stays unapplied. */
    readonly pending?: () => boolean;
    /**
     * Lets go of the columns the earlier value names (`setHierarchyOptions(false)`, ...). After a
     * successful release the grid holds none of its props until `run` succeeds.
     */
    readonly release?: () => void;
    /** This call is the release of its props. */
    readonly releasing?: boolean;
}

/** What `applyProps` applied: `applied` keeps the earlier value of every prop that failed. */
export interface AppliedProps {
    readonly applied: Props;
    /** The first error a setter threw, when `failed`. */
    readonly error?: unknown;
    readonly failed: boolean;
}

/**
 * Sends the props that changed between two renders to the grid's setters. Props without a
 * setter are reported to `warn` and otherwise ignored: changing them needs a remount.
 *
 * Every update runs even when an earlier one throws. A prop whose update threw, or whose change
 * was refused, keeps its earlier value in `applied`, so comparing the next render with `applied`
 * tries it again.
 */
export function applyProps<T extends object>(
    grid: Grid<T>,
    previous: Props,
    next: Props,
    warn: (prop: string) => void,
    latest: (value: unknown, prop: string) => unknown = (value) => value,
): AppliedProps {
    if (previous === next) return { applied: next, failed: false };
    const api = grid as unknown as Record<string, Callback>;
    const updates: Update[] = [];
    const notApplied = new Set<string>();

    // Data: the source kind is fixed at construction. A refused change stays unapplied, so
    // `previous` keeps describing the source the grid was created with.
    if (dataMode(previous) !== dataMode(next)) {
        warn(next.rowModelType !== previous.rowModelType ? 'rowModelType' : 'rowSource');
        for (const key of [...DATA_PROPS, 'rowModelType']) notApplied.add(key);
    } else
        updates.push({
            props: DATA_PROPS,
            run: () => {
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
            },
        });
    const dataChanged =
        dataMode(previous) === dataMode(next) &&
        DATA_PROPS.some((key) => previous[key] !== next[key]);

    const hierarchyChanged = changed(previous, next, HIERARCHY_PROPS, true);

    // A pinned total takes a place of its region's 100, and new rows, a new grouping or new
    // column values (a grouped column's `valueGetter`, also under a grouping set through the
    // grid) can add group totals, and leaving pivot shows them again. Totals turned off let go
    // of their places first. When two of the totals, the pinned rows, the rows, the hierarchy,
    // the columns and leaving pivot change together, the totals let go first too and are set
    // again after the pinned rows.
    const totalsChanged = !sameValue(previous.pinnedTotals, next.pinnedTotals);
    const rowsChanged = !sameValue(previous.pinnedRows, next.pinnedRows);
    const columnsChanged = next.columnDefs !== previous.columnDefs;
    const pivotLeft = Boolean(previous.pivot) && !next.pivot;
    const totalsReleasedFirst =
        Boolean(previous.pinnedTotals) &&
        (!next.pinnedTotals ||
            [
                totalsChanged,
                rowsChanged,
                dataChanged,
                hierarchyChanged,
                columnsChanged,
                pivotLeft,
            ].filter(Boolean).length >= 2);

    // A raised pivot limit comes before the schema that needs it, and turning pivot off before
    // the column changes an active pivot refuses. A lowered limit waits for the narrower schema.
    const previousLimit = previous.pivotColumnLimit ?? DEFAULT_PIVOT_COLUMN_LIMIT;
    const nextLimit = next.pivotColumnLimit ?? DEFAULT_PIVOT_COLUMN_LIMIT;
    const limit: Update | null =
        next.pivotColumnLimit !== previous.pivotColumnLimit
            ? { props: ['pivotColumnLimit'], run: () => api.setPivotColumnLimit(nextLimit) }
            : null;
    if (limit && nextLimit >= previousLimit) updates.unshift(limit);
    const pivotChanged = !sameValue(previous.pivot, next.pivot);
    const pivotOff = pivotChanged && !next.pivot;

    // Configuration that names columns (hierarchy, pivot, spans). Functions in the hierarchy
    // options call the latest prop, so an inline `getDataPath` or `keyGetter` is no change.
    const configuration: Update[] = [];
    const hierarchyHeld = previous.rowGrouping !== undefined || previous.treeData !== undefined;
    const hierarchyOff = next.rowGrouping === undefined && next.treeData === undefined;
    // The hierarchy the grid holds reads new rows (a tree reads their paths). When it changes
    // too, it lets go before the data: turned off there, or set again after the data.
    const hierarchyReleasedFirst = hierarchyChanged && hierarchyHeld && dataChanged;
    if (hierarchyReleasedFirst)
        updates.unshift({
            props: HIERARCHY_PROPS,
            run: () => api.setHierarchyOptions(false),
            releasing: !hierarchyOff,
        });
    if (hierarchyChanged && !(hierarchyReleasedFirst && hierarchyOff))
        configuration.push({
            props: HIERARCHY_PROPS,
            release:
                hierarchyHeld && !hierarchyReleasedFirst
                    ? (): unknown => api.setHierarchyOptions(false)
                    : undefined,
            run: () => {
                if (hierarchyOff) api.setHierarchyOptions(false);
                else
                    api.setHierarchyOptions(
                        Object.fromEntries(
                            HIERARCHY_PROPS.filter((key) => next[key] !== undefined).map((key) => [
                                key,
                                latest(next[key], key),
                            ]),
                        ),
                    );
            },
        });
    // An active pivot refuses column and hierarchy changes until it is released, so it goes first,
    // before the hierarchy lets go of new rows. Turned off, it goes there and stays off.
    if (pivotOff) updates.unshift({ props: ['pivot'], run: () => api.setPivot(false) });
    const pivotRelease = pivotChanged && !pivotOff && Boolean(previous.pivot);
    // New rows are checked against the pivot limit under the axis the grid holds. When the axis
    // changes with the rows or the hierarchy, the pivot is released first and set again after.
    const pivotReleasedFirst = pivotRelease && (dataChanged || hierarchyChanged);
    if (pivotReleasedFirst)
        updates.unshift({ props: ['pivot'], run: () => api.setPivot(false), releasing: true });
    const pivotOn: Update | null =
        pivotChanged && !pivotOff
            ? {
                  props: ['pivot'],
                  release:
                      previous.pivot && !pivotReleasedFirst
                          ? (): unknown => api.setPivot(false)
                          : undefined,
                  run: () => api.setPivot(next.pivot),
              }
            : null;
    if (pivotOn) configuration.push(pivotOn);
    if (!sameValue(previous.cellSpans, next.cellSpans))
        configuration.push({
            props: ['cellSpans'],
            release:
                Array.isArray(previous.cellSpans) && previous.cellSpans.length
                    ? (): unknown => api.setCellSpans([])
                    : undefined,
            run: () => api.setCellSpans(next.cellSpans ?? []),
        });

    if (
        next.columnDefs !== previous.columnDefs ||
        !sameValue(previous.columnGroups, next.columnGroups) ||
        !sameValue(previous.defaultColDef, next.defaultColDef)
    ) {
        const options: Record<string, unknown> = {};
        if (!sameValue(previous.columnGroups, next.columnGroups))
            options.columnGroups = next.columnGroups ?? [];
        if (!sameValue(previous.defaultColDef, next.defaultColDef))
            options.defaultColDef = next.defaultColDef ?? {};
        const columns: Update = {
            props: COLUMN_PROPS,
            run: () => api.setColumnDefs(next.columnDefs, options),
        };
        const before = columnIds(previous.columnDefs);
        const after = columnIds(next.columnDefs);
        const removes = before.some((id) => !after.includes(id));
        const adds = after.some((id) => !before.includes(id));
        const reorders = !adds && !removes && before.some((id, index) => id !== after[index]);
        if ((adds || removes || reorders) && pivotRelease) {
            // An active pivot refuses the change, a reorder too: it is released first and set
            // again after.
            updates.push(...releases(configuration), columns, ...configuration);
        } else if (!removes) {
            // New columns exist before the configuration names them.
            updates.push(columns, ...configuration);
        } else if (!adds || !configuration.length) {
            // The configuration lets go of columns before they are removed. A pivot turned on
            // refuses the removal, so it comes after the columns.
            const first = configuration.filter((update) => update !== pivotOn);
            updates.push(...first, columns, ...(pivotOn ? [pivotOn] : []));
        } else {
            // Both: the earlier configuration lets go of the removed columns, the columns change
            // once, and the new configuration names the new ones. So one render can move
            // grouping from column a to a new column b.
            updates.push(...releases(configuration), columns, ...configuration);
        }
    } else updates.push(...configuration);

    // Each area is its own call: an area that was applied before the other failed is recorded.
    // Fewer pinned rows are never refused, and their places can be what leaving pivot, new rows
    // or new columns need: an area that shrinks goes first, after the totals that let go, and an
    // area that grows after the rest. So a row can move from one area to the other.
    let pinnedRows: Record<string, unknown> | null = null;
    const pinsBefore = (previous.pinnedRows ?? {}) as Record<string, unknown>;
    const pinsAfter = (next.pinnedRows ?? {}) as Record<string, unknown>;
    const setAreas = (areas: readonly string[]): void => {
        pinnedRows ??= { ...pinsBefore };
        for (const area of areas) {
            api.setPinnedRows(area, pinsAfter[area] ?? []);
            if (pinsAfter[area] === undefined) delete pinnedRows[area];
            else pinnedRows[area] = pinsAfter[area];
        }
    };
    const count = (rows: Record<string, unknown>, area: string): number => {
        const value = rows[area];
        return Array.isArray(value) ? value.length : value === undefined ? 0 : Infinity;
    };
    const changedAreas = rowsChanged
        ? PINNED_AREAS.filter((area) => !sameValue(pinsBefore[area], pinsAfter[area]))
        : [];
    const shrinking = changedAreas.filter(
        (area) => count(pinsAfter, area) <= count(pinsBefore, area),
    );
    const growing = changedAreas.filter((area) => !shrinking.includes(area));
    // Sizes come before every other update: smaller rows or a shorter header can make the room
    // that new pinned rows, totals, grouping or pivot need, and larger ones are never refused
    // (pinned rows that no longer fit are clipped, as after a resize).
    // A busy grid (inside an event) or a detached container lays a size change out later, and
    // a failure then returns the grid to the sizes it had. Until the grid has laid it out, the
    // prop stays unapplied, so the next update sends it again: a call with the values the grid
    // already holds does nothing.
    const sizingPending = (): boolean => grid.isSizingPending();
    const sizes: Update[] = [];
    if (next.theme !== previous.theme)
        sizes.push({
            props: ['theme'],
            run: () => api.setTheme(next.theme ?? 'auto'),
            pending: sizingPending,
        });
    // Density first: the row and header heights read their tokens under the new density.
    if (next.density !== previous.density)
        sizes.push({
            props: ['density'],
            run: () => api.setDensity((next.density as GridDensity | undefined) ?? 'default'),
            pending: sizingPending,
        });
    if (next.rowHeight !== previous.rowHeight)
        sizes.push({
            props: ['rowHeight'],
            run: () => api.setRowHeight((next.rowHeight as number | undefined) ?? null),
            pending: sizingPending,
        });
    if (next.headerRowHeight !== previous.headerRowHeight)
        sizes.push({
            props: ['headerRowHeight'],
            run: () => api.setHeaderRowHeight((next.headerRowHeight as number | undefined) ?? null),
        });
    if (growing.length) updates.push({ props: ['pinnedRows'], run: () => setAreas(growing) });
    if (shrinking.length)
        updates.unshift({
            props: ['pinnedRows'],
            run: () => setAreas(shrinking),
            releasing: growing.length > 0,
        });
    if (totalsReleasedFirst)
        updates.unshift({
            props: ['pinnedTotals'],
            run: () => api.setPinnedTotals(false),
            releasing: Boolean(next.pinnedTotals),
        });
    if ((totalsChanged || totalsReleasedFirst) && !(totalsReleasedFirst && !next.pinnedTotals))
        updates.push({
            props: ['pinnedTotals'],
            run: () => api.setPinnedTotals(next.pinnedTotals ?? false),
        });
    if (limit && nextLimit < previousLimit) updates.push(limit);
    updates.unshift(...sizes);

    if (next.reorderHandle !== previous.reorderHandle) {
        const { reorderHandle = 'always' } = next;
        updates.push({
            props: ['reorderHandle'],
            run: () => api.setReorderHandle(reorderHandle as GridReorderHandleMode),
        });
    }

    for (const key of new Set([...Object.keys(previous), ...Object.keys(next)]))
        if (
            !RUNTIME_PROPS.has(key) &&
            !ELEMENT_PROPS.has(key) &&
            !(key in EVENT_PROPS) &&
            key !== 'rowModelType' &&
            // The grid calls the latest of a wrapped function, also inside an option object
            // (`columnMenu={{ getItems }}`), so a new closure is no change.
            !sameValue(previous[key], next[key], 0, !UNWRAPPED_PROPS.has(key))
        )
            warn(key);

    // What the grid holds for each prop: the earlier value until an update succeeds, nothing
    // after a release, the next value after the update, and a size it has not laid out yet.
    const held = new Map<string, 'previous' | 'released' | 'pending' | 'next'>();
    let failed = false;
    let error: unknown;
    for (const update of updates) {
        for (const key of update.props) if (!held.has(key)) held.set(key, 'previous');
        try {
            update.run();
            if (update.pending?.()) {
                for (const key of update.props) held.set(key, 'pending');
                continue;
            }
            for (const key of update.props) held.set(key, update.releasing ? 'released' : 'next');
        } catch (thrown) {
            if (!failed) error = thrown;
            failed = true;
        }
    }
    for (const [key, state] of held) if (state !== 'next') notApplied.add(key);
    // A growing area can succeed after a shrinking one failed.
    const pins: Record<string, unknown> | null = pinnedRows;
    if (pins && PINNED_AREAS.some((area) => !sameValue(pins[area], pinsAfter[area])))
        notApplied.add('pinnedRows');

    if (!notApplied.size) return { applied: next, failed };
    const applied: Record<string, unknown> = { ...next };
    for (const key of notApplied)
        // A value the grid may still drop compares unequal to every prop, so the next update
        // sends the prop again, also when it goes back to the earlier value.
        if (held.get(key) === 'pending') applied[key] = PENDING;
        else if (held.get(key) === 'released' || previous[key] === undefined) delete applied[key];
        else applied[key] = previous[key];
    // The pinned areas that were applied before one failed.
    if (notApplied.has('pinnedRows') && pinnedRows)
        if (sameValue(pinnedRows, previous.pinnedRows ?? {}))
            applied.pinnedRows = previous.pinnedRows;
        else applied.pinnedRows = pinnedRows;
    return failed ? { applied, error, failed } : { applied, failed };
}

/** The releases of the configuration that has one, as updates of their own. */
function releases(configuration: readonly Update[]): Update[] {
    return configuration.flatMap((update) =>
        update.release ? [{ props: update.props, run: update.release, releasing: true }] : [],
    );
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

/** Elements an editor's focus goes to first, the same list as the core's. */
const FOCUSABLE =
    'input, select, textarea, button, [contenteditable=""], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
/** Then elements only a script can focus, such as a listbox root. */
const SCRIPT_FOCUSABLE = '[tabindex="-1"]';

/**
 * Focuses the first element inside `element` that takes focus, and reports whether one did.
 * Hidden inputs, disabled controls and elements that are not rendered match the selector but do
 * not take focus, so they are skipped. Elements with `tabindex="-1"` come last.
 */
export function focusFirst(element: HTMLElement): boolean {
    for (const selector of [FOCUSABLE, SCRIPT_FOCUSABLE])
        for (const target of element.querySelectorAll<HTMLElement>(selector)) {
            target.focus({ preventScroll: true });
            if (target.ownerDocument.activeElement === target) return true;
        }
    return false;
}

/**
 * The value and controls of one component editor. `commit` and `cancel` act only on the edit
 * session the editor was started for: called later, for example when asynchronous validation
 * ends after the user moved to another cell, they do nothing instead of ending another session.
 */
export class EditorControls<T extends object> {
    /** The value the grid reads when the edit commits. */
    value: unknown;
    private token: number | null = null;
    private readonly params: Readonly<CellEditorParams<T>>;

    constructor(params: Readonly<CellEditorParams<T>>) {
        this.params = params;
        this.value = params.value;
    }

    /** The grid started the editor's session: called from the editor's `start`. */
    start(): void {
        this.token = this.params.api.getEditSession()?.token ?? null;
    }

    /** The editor is destroyed: its controls do nothing from now on. */
    end(): void {
        this.token = null;
    }

    readonly setValue = (value: unknown): void => {
        this.value = value;
    };

    readonly commit = (): void => {
        if (this.current()) this.params.api.commitEditing(this.value);
    };

    readonly cancel = (): void => {
        if (this.current()) this.params.api.cancelEditing();
    };

    private current(): boolean {
        return this.token !== null && this.params.api.getEditSession()?.token === this.token;
    }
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
    private readonly adapter: string;
    private readonly remount: string;
    private readonly read: () => Props;

    /**
     * @param adapter The package name used in warnings.
     * @param remount How an application remounts the grid in this framework.
     * @param read The latest props: event and callback wrappers read them when called.
     */
    constructor(adapter: string, remount: string, read: () => Props) {
        this.adapter = adapter;
        this.remount = remount;
        this.read = read;
    }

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
            // Callbacks read at construction (`getRowId`, `getFullWidth`, `columnMenu.getItems`,
            // …) call the latest prop, so an inline function is no change. Options with a
            // setter get each new value from `applyProps` instead.
            options[key] =
                (RUNTIME_PROPS.has(key) && !LATEST_RUNTIME_PROPS.has(key)) ||
                UNWRAPPED_PROPS.has(key)
                    ? value
                    : this.latest(value, [key], 0);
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
        const result = applyProps(
            grid,
            previous,
            next,
            (prop) => this.warn(prop),
            (value, prop) => this.latest(value, [prop], 0),
        );
        this.applied = result.applied;
        if (result.failed) throw result.error;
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

    /**
     * The value with every function, also in nested plain objects and arrays, replaced by one
     * that calls the function at the same path of the latest props (the first one when the
     * path no longer holds a function). Values without functions stay as they are.
     */
    private latest(value: unknown, path: readonly (string | number)[], depth: number): unknown {
        if (typeof value === 'function') {
            const initial = value as Callback;
            return (...args: unknown[]): unknown => {
                let current: unknown = this.read();
                for (const segment of path)
                    current =
                        typeof current === 'object' && current !== null
                            ? (current as Record<string | number, unknown>)[segment]
                            : undefined;
                return (typeof current === 'function' ? (current as Callback) : initial)(...args);
            };
        }
        if (depth > 8 || !containsFunction(value)) return value;
        if (Array.isArray(value))
            return value.map((item, index) => this.latest(item, [...path, index], depth + 1));
        return Object.fromEntries(
            Object.entries(value as Record<string, unknown>).map(([key, item]) => [
                key,
                this.latest(item, [...path, key], depth + 1),
            ]),
        );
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
