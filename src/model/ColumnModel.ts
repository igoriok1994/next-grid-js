import { DEFAULT_VALUE_LABELS, type GridValueLabels } from '../locale/valueLabels.ts';
import type {
    CellClassParams,
    CellDataType,
    BaseColumnDef,
    ColumnDef,
    ColumnPin,
    ColumnState,
    ColumnStateItem,
    ColumnStatePatch,
    ComparatorParams,
    FilterPredicateParams,
    QuickFilterTextGetterParams,
    ValueFormatterParams,
    ValueGetterParams,
    CellEditParams,
    CellEditorParams,
    CellEditorInstance,
    CellRendererParams,
    PinnedCellRendererParams,
    CellRendererInstance,
    ValueChangeParams,
    IndexRange,
} from '../types';
import { INITIAL_COLUMN_CONTEXT, resolveColumnLayout, sameLayoutContext } from './ColumnLayout.ts';
import type { ColumnLayoutContext, ColumnLayoutSnapshot } from './ColumnLayout';
import { EMPTY_COLUMN_CLASS_TOKENS, normalizeColumnClassTokens } from './ColumnPresentation.ts';

const DEFAULT_WIDTH = 150;
export const SELECTION_COLUMN_WIDTH = 40;
const EMPTY_RANGE: IndexRange = { first: 0, last: -1 };
const CELL_DATA_TYPES = new Set<CellDataType>([
    'auto',
    'text',
    'number',
    'boolean',
    'date',
    'dateTime',
]);
const GENERATED_COLUMN_PRESENTATION = {
    align: 'start',
    cellClass: EMPTY_COLUMN_CLASS_TOKENS,
    headerClass: EMPTY_COLUMN_CLASS_TOKENS,
} as const;
const HEADER_STATE_CLASS_TOKENS = new Set(['sorted', 'sorted-asc', 'sorted-desc', 'locked']);

export interface NormalizedColumn<T extends object> {
    readonly kind?: 'selection' | 'hierarchy' | 'pivotGroup' | 'pivotResult';
    readonly colId: string;
    readonly key?: keyof T & string;
    readonly name: string;
    readonly width: number;
    readonly minWidth: number;
    readonly maxWidth?: number;
    readonly flex: number | null;
    readonly pinned: ColumnPin;
    readonly isVisible: boolean;
    readonly isMovable: boolean;
    readonly cellDataType: CellDataType;
    readonly align: NonNullable<BaseColumnDef<T>['align']>;
    readonly cellClass:
        | readonly string[]
        | ((params: CellClassParams<T>) => string | readonly string[] | null | undefined);
    readonly headerClass: readonly string[];
    readonly isSortable: boolean;
    readonly isResizable: boolean;
    readonly isFilterable: boolean;
    readonly isEditable: boolean | ((params: CellEditParams<T>) => boolean);
    readonly valueParser?: (params: ValueChangeParams<T>) => unknown;
    readonly valueValidator?: (params: ValueChangeParams<T>) => string | null;
    readonly valueSetter?: (params: ValueChangeParams<T>) => T;
    readonly valueEquals?: (params: ValueChangeParams<T>) => boolean;
    readonly valueVersion: number;
    readonly valueGetter?: (params: ValueGetterParams<T>) => unknown;
    readonly formatter?: (params: ValueFormatterParams<T>) => string;
    readonly comparator?: (params: ComparatorParams<T>) => number;
    readonly quickFilterTextGetter?: (params: QuickFilterTextGetterParams<T>) => string;
    readonly filterPredicate?: (params: FilterPredicateParams<T>) => boolean;
    readonly editor?: (value: unknown, row: T) => HTMLElement;
    readonly cellEditor?: (params: Readonly<CellEditorParams<T>>) => CellEditorInstance;
    readonly cellRenderer?: (params: Readonly<CellRendererParams<T>>) => CellRendererInstance<T>;
    readonly pinnedCellRenderer?: (
        params: Readonly<PinnedCellRendererParams<T>>,
    ) => CellRendererInstance<T, PinnedCellRendererParams<T>>;
}

export interface PreparedColumnTransaction<T extends object> {
    readonly baseVersion: number;
    readonly state: Readonly<ColumnState>;
    readonly layout: Readonly<ColumnLayoutSnapshot<T>>;
}

/** What a `setColumnDefs` call changes, prepared by the column model before anything commits. */
export interface PreparedColumnDefinitions {
    /** Anything differs from the current definitions. */
    readonly changed: boolean;
    /** Columns were added, removed or reordered. */
    readonly structural: boolean;
    /** The column state changes: columns were added, removed or reordered, or widths moved. */
    readonly stateChanged: boolean;
    /** The source column IDs in the new definition order. */
    readonly columnIds: readonly string[];
    readonly added: readonly string[];
    readonly removed: readonly string[];
    /** Kept columns whose values, order or filter membership may differ. */
    readonly processingChanged: readonly string[];
    /** Kept columns whose editing behavior differs. */
    readonly editingChanged: readonly string[];
}

interface DefinitionSnapshot<T extends object> {
    readonly columns: readonly Readonly<NormalizedColumn<T>>[];
    readonly columnsById: ReadonlyMap<string, Readonly<NormalizedColumn<T>>>;
    readonly sources: ReadonlyMap<string, ColumnDef<T>>;
    readonly defaultColDef: Readonly<BaseColumnDef<T>> | undefined;
    readonly state: Readonly<ColumnState>;
    readonly sourceVisualState: Readonly<ColumnState> | null;
    readonly initialState: Readonly<ColumnState>;
    readonly processingIndices: ReadonlyMap<string, number>;
    readonly definitionRevision: number;
}

export interface HierarchyColumnDefinition {
    readonly colId: string;
    readonly name: string;
    readonly width: number;
    readonly minWidth: number;
    readonly maxWidth?: number;
    readonly flex: number | null;
    readonly pinned: ColumnPin;
    readonly isMovable: boolean;
    readonly isResizable: boolean;
}

export interface PivotColumnDefinition {
    readonly kind: 'pivotGroup' | 'pivotResult';
    readonly colId: string;
    readonly name: string;
    readonly width?: number;
    readonly minWidth?: number;
    readonly maxWidth?: number;
    readonly flex?: number | null;
    readonly pinned?: ColumnPin;
    readonly isMovable?: boolean;
    readonly isResizable?: boolean;
}

interface PivotSourceColumns<T extends object> {
    readonly definitions: ReadonlyMap<string, Readonly<NormalizedColumn<T>>>;
    readonly columns: readonly Readonly<NormalizedColumn<T>>[];
    readonly hierarchy: Readonly<NormalizedColumn<T>> | null;
    readonly initial: Readonly<ColumnStateItem> | null;
    readonly state: Readonly<ColumnState>;
}

export class ColumnModel<T extends object> {
    private pivotColumns: readonly Readonly<NormalizedColumn<T>>[] | null = null;
    private sourceVisualState: Readonly<ColumnState> | null = null;
    private pivotLookup: {
        columns: readonly Readonly<NormalizedColumn<T>>[];
        byId: ReadonlyMap<string, Readonly<NormalizedColumn<T>>>;
    } | null = null;
    private selectionColumn: Readonly<NormalizedColumn<T>> | null;
    private hierarchyColumn: Readonly<NormalizedColumn<T>> | null = null;
    private hierarchyDefinition: Readonly<NormalizedColumn<T>> | null = null;
    private hierarchyInitialState: Readonly<ColumnStateItem> | null = null;
    private columns: readonly Readonly<NormalizedColumn<T>>[];
    private columnsById: ReadonlyMap<string, Readonly<NormalizedColumn<T>>>;
    private initialState: Readonly<ColumnState>;
    private processingIndices: ReadonlyMap<string, number>;
    private state: Readonly<ColumnState>;
    private layout: Readonly<ColumnLayoutSnapshot<T>>;
    private capacityCache: {
        readonly layoutVersion: number;
        readonly width: number;
        readonly overscan: number;
        readonly count: number;
    } | null = null;
    private destroyed = false;
    /** The definition object behind each source column, to reuse unchanged ones. */
    private definitionSources: ReadonlyMap<string, ColumnDef<T>>;
    private defaultColDef: Readonly<BaseColumnDef<T>> | undefined;
    /** Source of `valueVersion` for redefined columns; construction uses 0. */
    private definitionRevision = 0;
    private preparedDefinitions = new WeakMap<
        PreparedColumnDefinitions,
        { readonly base: Readonly<ColumnState>; readonly next: DefinitionSnapshot<T> }
    >();
    /** The definitions before `stageDefinitions`, until they are accepted or discarded. */
    private staged: DefinitionSnapshot<T> | null = null;
    /** Staged definitions whose layout has not been committed yet. */
    private layoutStale = false;
    private prepared = new WeakMap<
        PreparedColumnTransaction<T>,
        {
            readonly columns: readonly Readonly<NormalizedColumn<T>>[];
            readonly columnsById: ReadonlyMap<string, Readonly<NormalizedColumn<T>>>;
            readonly hierarchyColumn: Readonly<NormalizedColumn<T>> | null;
            readonly hierarchyDefinition: Readonly<NormalizedColumn<T>> | null;
            readonly hierarchyInitialState: Readonly<ColumnStateItem> | null;
            readonly pivotColumns: readonly Readonly<NormalizedColumn<T>>[] | null;
            readonly sourceVisualState: Readonly<ColumnState> | null;
        }
    >();

    /** The grid's value labels: generated column names and total row labels. */
    readonly valueLabels: Readonly<GridValueLabels>;

    constructor(
        columnDefs: readonly ColumnDef<T>[],
        defaultColDef?: Readonly<BaseColumnDef<T>>,
        selection?: Readonly<{ pinned: 'start' | 'end' }>,
        valueLabels: Readonly<GridValueLabels> = DEFAULT_VALUE_LABELS,
    ) {
        this.valueLabels = valueLabels;
        assertDefinitions(columnDefs);
        if (defaultColDef !== undefined) assertDefaultColDef(defaultColDef);
        this.defaultColDef = defaultColDef;
        const columnsById = new Map<string, Readonly<NormalizedColumn<T>>>();
        const sources = new Map<string, ColumnDef<T>>();
        this.columns = Object.freeze(
            columnDefs.map((def) => {
                const column = normalizeDefinition(def, defaultColDef, 0);
                if (columnsById.has(column.colId)) {
                    throw new Error(`Duplicate column colId "${column.colId}"`);
                }
                columnsById.set(column.colId, column);
                sources.set(column.colId, def);
                return column;
            }),
        );
        this.definitionSources = sources;
        this.columnsById = columnsById;
        this.processingIndices = new Map(
            this.columns.map((column, index) => [column.colId, index]),
        );
        if (selection && selection.pinned !== 'start' && selection.pinned !== 'end')
            throw new Error('Selection column must be pinned to start or end');
        let utilityId = '__next_grid_selection__';
        for (let suffix = 1; columnsById.has(utilityId); suffix++)
            utilityId = `__next_grid_selection__${suffix}`;
        this.selectionColumn = selection
            ? Object.freeze({
                  kind: 'selection',
                  colId: utilityId,
                  name: valueLabels.rowSelectionColumn,
                  width: SELECTION_COLUMN_WIDTH,
                  minWidth: SELECTION_COLUMN_WIDTH,
                  maxWidth: SELECTION_COLUMN_WIDTH,
                  flex: null,
                  pinned: selection.pinned,
                  isVisible: true,
                  isMovable: false,
                  isSortable: false,
                  isResizable: false,
                  isFilterable: false,
                  isEditable: false,
                  cellDataType: 'boolean',
                  ...GENERATED_COLUMN_PRESENTATION,
                  valueVersion: 0,
              })
            : null;

        this.state = freezeState(
            this.columns.map(({ colId, width, isVisible, pinned, flex }) => ({
                colId,
                width,
                isVisible,
                pinned,
                flex,
            })),
        );
        this.initialState = this.state;
        this.layout = resolveColumnLayout(
            this.state,
            this.columnsById,
            INITIAL_COLUMN_CONTEXT,
            0,
            true,
            undefined,
            this.selectionColumn ?? undefined,
        );
    }

    getColumnState(): Readonly<ColumnState> {
        return this.state;
    }

    /**
     * Validates and normalizes replacement definitions and reconciles the column state, without
     * changing the model. Identity is `colId`: a kept column keeps its user state, an identical
     * definition object (with unchanged defaults) keeps its normalized column, an added column
     * takes its definition's state after the nearest kept column before it, and a removed column
     * leaves the state.
     */
    prepareDefinitions(
        columnDefs: readonly ColumnDef<T>[],
        defaultColDef: Readonly<BaseColumnDef<T>> | undefined = this.defaultColDef,
    ): Readonly<PreparedColumnDefinitions> {
        this.assertActive();
        if (this.staged) throw new Error('Column definitions are already staged');
        assertDefinitions(columnDefs);
        if (defaultColDef !== undefined) assertDefaultColDef(defaultColDef);
        const sameDefaults = defaultColDef === this.defaultColDef;
        const reserved = new Set(
            [this.selectionColumn?.colId, this.hierarchyColumn?.colId].filter(
                (id): id is string => id !== undefined,
            ),
        );
        const previous = new Map(this.columns.map((column) => [column.colId, column]));
        const sourceIds = new Map<ColumnDef<T>, string>();
        if (sameDefaults)
            for (const [id, source] of this.definitionSources) sourceIds.set(source, id);
        let revision = this.definitionRevision;
        const byId = new Map<string, Readonly<NormalizedColumn<T>>>();
        const sources = new Map<string, ColumnDef<T>>();
        const columns = Object.freeze(
            columnDefs.map((def) => {
                const reusedId = sourceIds.get(def);
                const column =
                    reusedId !== undefined && previous.has(reusedId)
                        ? previous.get(reusedId)!
                        : normalizeDefinition(def, defaultColDef, ++revision);
                if (reserved.has(column.colId))
                    throw new Error(`Column colId "${column.colId}" is reserved`);
                if (byId.has(column.colId))
                    throw new Error(`Duplicate column colId "${column.colId}"`);
                byId.set(column.colId, column);
                sources.set(column.colId, def);
                return column;
            }),
        );
        const oldIds = this.columns.map((column) => column.colId);
        const newIds = columns.map((column) => column.colId);
        const added = newIds.filter((id) => !previous.has(id));
        const removed = oldIds.filter((id) => !byId.has(id));
        const structural =
            oldIds.length !== newIds.length || oldIds.some((id, index) => id !== newIds[index]);
        if (structural && this.pivotColumns !== null)
            throw new Error('Columns cannot be added, removed or reordered while pivot is enabled');
        const processingChanged: string[] = [];
        const editingChanged: string[] = [];
        for (const column of columns) {
            const old = previous.get(column.colId);
            if (!old || old === column) continue;
            if (PROCESSING_PROPERTIES.some((property) => old[property] !== column[property]))
                processingChanged.push(column.colId);
            if (EDITING_PROPERTIES.some((property) => old[property] !== column[property]))
                editingChanged.push(column.colId);
        }
        const changed =
            structural ||
            !sameDefaults ||
            columns.some((column) => previous.get(column.colId) !== column);

        // In pivot the visual state belongs to the result columns; the source state is suspended.
        const base = this.pivotColumns ? this.sourceVisualState! : this.state;
        // A kept width follows the new minWidth/maxWidth, so the state stays valid to restore.
        const state = clampWidths(
            structural ? placeColumns(base, columns, previous, this.hierarchyColumn?.colId) : base,
            byId,
        );
        const snapshot: DefinitionSnapshot<T> = {
            columns,
            columnsById: byId,
            sources,
            defaultColDef,
            state,
            sourceVisualState: this.pivotColumns ? state : this.sourceVisualState,
            initialState: freezeState(columns.map(columnStateItem)),
            processingIndices: new Map(newIds.map((id, index) => [id, index])),
            definitionRevision: revision,
        };
        const prepared = Object.freeze({
            changed,
            structural,
            // In pivot the visible state belongs to the result columns.
            stateChanged: this.pivotColumns === null && state !== base,
            columnIds: Object.freeze(newIds),
            added: Object.freeze(added),
            removed: Object.freeze(removed),
            processingChanged: Object.freeze(processingChanged),
            editingChanged: Object.freeze(editingChanged),
        });
        this.preparedDefinitions.set(prepared, { base: this.state, next: snapshot });
        return prepared;
    }

    /**
     * Makes prepared definitions current for lookups and processing. The command then commits a
     * column transaction (which rebuilds the layout) and accepts them, or discards them on failure.
     */
    stageDefinitions(prepared: Readonly<PreparedColumnDefinitions>): void {
        this.assertActive();
        if (this.staged) throw new Error('Column definitions are already staged');
        const entry = this.preparedDefinitions.get(prepared);
        if (!entry) throw new Error('Foreign or used column definitions');
        if (entry.base !== this.state) throw new Error('Stale column definitions');
        this.preparedDefinitions.delete(prepared);
        this.staged = this.captureDefinitions();
        const { next } = entry;
        const stateById = new Map(next.state.columns.map((item) => [item.colId, item]));
        this.columns = Object.freeze(
            next.columns.map((column) => {
                const item = stateById.get(column.colId);
                return item && !sameColumnState(column, item)
                    ? Object.freeze({ ...column, ...item })
                    : column;
            }),
        );
        const byId = new Map(this.columns.map((column) => [column.colId, column]));
        if (this.hierarchyColumn) byId.set(this.hierarchyColumn.colId, this.hierarchyColumn);
        this.columnsById = byId;
        this.definitionSources = next.sources;
        this.defaultColDef = next.defaultColDef;
        if (!this.pivotColumns) this.state = next.state;
        this.sourceVisualState = next.sourceVisualState;
        this.initialState = next.initialState;
        this.processingIndices = next.processingIndices;
        this.definitionRevision = next.definitionRevision;
        this.capacityCache = null;
        this.layoutStale = true;
    }

    /** The state with every width inside the current columns' minWidth/maxWidth. */
    clampColumnWidths(state: Readonly<ColumnState>): Readonly<ColumnState> {
        return clampWidths(state, this.columnsById);
    }

    /** Changes whenever a column definition is replaced; renderers rebind their labels. */
    getDefinitionRevision(): number {
        return this.definitionRevision;
    }

    /** Staged definitions wait for a column transaction to commit their layout. */
    hasStagedLayout(): boolean {
        return this.layoutStale;
    }

    /** Keeps staged definitions once a column transaction has committed their layout. */
    acceptStagedDefinitions(): void {
        if (!this.staged) throw new Error('No column definitions are staged');
        if (this.layoutStale)
            throw new Error('Staged column definitions need a column transaction first');
        this.staged = null;
    }

    /**
     * Restores the definitions from before `stageDefinitions` when the command fails before it
     * commits. Returns false when there is nothing to restore or a column transaction already
     * committed them.
     */
    discardStagedDefinitions(): boolean {
        const previous = this.staged;
        if (!previous) return false;
        this.staged = null;
        if (!this.layoutStale) return false;
        this.layoutStale = false;
        this.columns = previous.columns;
        this.columnsById = previous.columnsById;
        this.definitionSources = previous.sources;
        this.defaultColDef = previous.defaultColDef;
        this.state = previous.state;
        this.sourceVisualState = previous.sourceVisualState;
        this.initialState = previous.initialState;
        this.processingIndices = previous.processingIndices;
        this.definitionRevision = previous.definitionRevision;
        this.capacityCache = null;
        return true;
    }

    private captureDefinitions(): DefinitionSnapshot<T> {
        return {
            columns: this.columns,
            columnsById: this.columnsById,
            sources: this.definitionSources,
            defaultColDef: this.defaultColDef,
            state: this.state,
            sourceVisualState: this.sourceVisualState,
            initialState: this.initialState,
            processingIndices: this.processingIndices,
            definitionRevision: this.definitionRevision,
        };
    }

    preparePivotColumns(
        definitions: readonly Readonly<PivotColumnDefinition>[] | null,
        context: Readonly<ColumnLayoutContext> = this.layout.context,
        restore?: Readonly<ColumnState>,
        source?: Readonly<PivotSourceColumns<T>>,
    ): PreparedColumnTransaction<T> | null {
        this.assertActive();
        if (definitions === null) {
            if (this.pivotColumns === null && !source)
                return restore
                    ? this.prepareColumnRestore(restore, context)
                    : this.prepareReflow(context);
            const base = source?.state ?? this.sourceVisualState!;
            const state = restore ?? base;
            this.assertCompleteRestore(state, base.columns.length);
            const normalized = this.normalizeColumnPatch(
                { version: 1, columns: state.columns, applyOrder: true },
                base,
                source?.definitions ?? this.columnsById,
                source?.hierarchy?.colId ?? this.hierarchyColumn?.colId,
            );
            return this.prepare(
                normalized,
                context,
                false,
                source?.definitions ?? this.columnsById,
                source ? source.hierarchy : this.hierarchyDefinition,
                source ? source.initial : this.hierarchyInitialState,
                null,
                null,
                source,
            );
        }
        if (!Array.isArray(definitions)) throw new Error('Pivot columns must be an array');
        const ids = new Set<string>();
        const next = Object.freeze(
            definitions.map((definition: Readonly<PivotColumnDefinition>) => {
                assertRecord(definition, 'Pivot column');
                assertProperties(
                    definition,
                    [
                        'kind',
                        'colId',
                        'name',
                        'width',
                        'minWidth',
                        'maxWidth',
                        'flex',
                        'pinned',
                        'isMovable',
                        'isResizable',
                    ],
                    'Pivot column',
                );
                if (
                    (definition.kind !== 'pivotGroup' && definition.kind !== 'pivotResult') ||
                    typeof definition.colId !== 'string' ||
                    !definition.colId.trim() ||
                    typeof definition.name !== 'string'
                )
                    throw new Error('Invalid pivot visual column');
                if (
                    ids.has(definition.colId) ||
                    this.columnsById.has(definition.colId) ||
                    this.selectionColumn?.colId === definition.colId
                )
                    throw new Error(`Pivot column ID collision "${definition.colId}"`);
                ids.add(definition.colId);
                const column: Readonly<NormalizedColumn<T>> = Object.freeze({
                    kind: definition.kind,
                    colId: definition.colId,
                    name: definition.name,
                    width:
                        definition.width ??
                        (definition.kind === 'pivotGroup' ? 220 : DEFAULT_WIDTH),
                    minWidth: definition.minWidth ?? 40,
                    maxWidth: definition.maxWidth,
                    flex: definition.flex ?? null,
                    pinned: definition.pinned ?? null,
                    isVisible: true,
                    isMovable: definition.isMovable ?? true,
                    isResizable: definition.isResizable ?? true,
                    isSortable: definition.kind === 'pivotResult',
                    isFilterable: false,
                    isEditable: false,
                    cellDataType: 'auto',
                    ...GENERATED_COLUMN_PRESENTATION,
                    valueVersion: 0,
                });
                validateShared(column, column.colId);
                return column;
            }),
        );
        if (next.filter((column) => column.kind === 'pivotGroup').length > 1)
            throw new Error('Pivot admits one structural group column');
        const byId = new Map(next.map((column) => [column.colId, column]));
        const current = this.pivotColumns ? this.state.columns : [];
        const items = [
            ...current.filter((item) => byId.has(item.colId)),
            ...next
                .filter((column) => !current.some((item) => item.colId === column.colId))
                .map(columnStateItem),
        ];
        let state = freezeState(items);
        if (restore) {
            this.assertCompleteRestore(restore, next.length);
            // Restore may have all measures hidden; reconciliation reveals the first canonical one.
            const patched = restore.columns.map((item) => ({ ...item }));
            const measures = next.filter((column) => column.kind === 'pivotResult');
            if (
                measures.length &&
                !patched.some(
                    (item) => item.isVisible && byId.get(item.colId)?.kind === 'pivotResult',
                )
            ) {
                const first = patched.find((item) => item.colId === measures[0].colId);
                if (first) first.isVisible = true;
            }
            state = this.normalizeColumnPatch(
                { version: 1, columns: patched, applyOrder: true },
                state,
                byId,
                next.find((column) => column.kind === 'pivotGroup')?.colId,
            );
        }
        if (
            !source &&
            sameState(state.columns, this.state.columns) &&
            this.pivotColumns &&
            next.length === this.pivotColumns.length &&
            next.every((column, i) => {
                const old = this.pivotColumns![i];
                return (
                    column.colId === old.colId &&
                    column.kind === old.kind &&
                    column.name === old.name &&
                    column.minWidth === old.minWidth &&
                    column.maxWidth === old.maxWidth &&
                    column.isMovable === old.isMovable &&
                    column.isResizable === old.isResizable
                );
            })
        )
            return this.prepareReflow(context);
        return this.prepare(
            state,
            context,
            false,
            byId,
            source ? source.hierarchy : this.hierarchyDefinition,
            source ? source.initial : this.hierarchyInitialState,
            next,
            source?.state ?? this.sourceVisualState ?? this.state,
            source,
        );
    }

    preparePivotSourceColumns(
        definition: Readonly<HierarchyColumnDefinition> | null,
        restore?: Readonly<ColumnState>,
    ): Readonly<PivotSourceColumns<T>> {
        this.assertActive();
        const hierarchy = definition ? this.normalizeHierarchyColumn(definition) : null;
        const initial = hierarchy ? columnStateItem(hierarchy) : null;
        const base = this.sourceVisualState ?? this.state;
        const oldId = this.hierarchyColumn?.colId;
        const definitions = new Map(this.columnsById);
        if (oldId) definitions.delete(oldId);
        if (hierarchy) definitions.set(hierarchy.colId, hierarchy);
        const items = base.columns.filter((item) => item.colId !== oldId);
        if (hierarchy)
            items.unshift(base.columns.find((item) => item.colId === hierarchy.colId) ?? initial!);
        let state = freezeState(items);
        if (restore) {
            this.assertCompleteRestore(restore, items.length);
            state = this.normalizeColumnPatch(
                { version: 1, columns: restore.columns, applyOrder: true },
                state,
                definitions,
                hierarchy?.colId,
            );
        }
        const stateById = new Map(state.columns.map((item) => [item.colId, item]));
        const columns = Object.freeze(
            this.columns.map((column) =>
                Object.freeze({ ...column, ...stateById.get(column.colId) }),
            ),
        );
        const normalizedHierarchy = hierarchy
            ? Object.freeze({ ...hierarchy, ...stateById.get(hierarchy.colId) })
            : null;
        const lookup = new Map(columns.map((column) => [column.colId, column]));
        if (normalizedHierarchy) lookup.set(normalizedHierarchy.colId, normalizedHierarchy);
        return Object.freeze({
            definitions: lookup,
            columns,
            hierarchy: normalizedHierarchy,
            initial,
            state,
        });
    }

    getVisualColumnById(colId: string): Readonly<NormalizedColumn<T>> | undefined {
        return this.pivotColumns === null
            ? this.getColumnById(colId)
            : this.pivotColumns.find((column) => column.colId === colId);
    }
    hasVisualColumn(colId: string): boolean {
        return this.getVisualColumnById(colId) !== undefined;
    }

    private visualDefinitions(): ReadonlyMap<string, Readonly<NormalizedColumn<T>>> {
        if (this.pivotColumns === null) return this.columnsById;
        if (this.pivotLookup?.columns !== this.pivotColumns)
            this.pivotLookup = {
                columns: this.pivotColumns,
                byId: new Map(this.pivotColumns.map((column) => [column.colId, column])),
            };
        return this.pivotLookup.byId;
    }

    prepareHierarchyColumn(
        definition: Readonly<HierarchyColumnDefinition> | null,
        context: Readonly<ColumnLayoutContext> = this.layout.context,
        restore?: Readonly<ColumnState>,
    ): PreparedColumnTransaction<T> | null {
        this.assertActive();
        let next = definition === null ? null : this.normalizeHierarchyColumn(definition);
        if (sameHierarchyDefinition(next, this.hierarchyDefinition))
            next = this.hierarchyDefinition;
        let definitions = this.columnsById;
        let state = this.state;
        let initial = this.hierarchyInitialState;
        if (next !== this.hierarchyDefinition) {
            const updated = new Map(this.columnsById);
            const previousId = this.hierarchyColumn?.colId;
            if (previousId) updated.delete(previousId);
            if (next) updated.set(next.colId, next);
            definitions = updated;
            initial = next ? columnStateItem(next) : null;
            const items: Readonly<ColumnStateItem>[] = [];
            for (const item of this.state.columns) {
                if (item.colId !== previousId) items.push(item);
                else if (next && next.colId === previousId) items.push(initial!);
            }
            if (next && next.colId !== previousId) items.unshift(initial!);
            state = sameState(items, this.state.columns) ? this.state : freezeState(items);
        }
        if (restore !== undefined) {
            this.assertCompleteRestore(restore, state.columns.length);
            state = this.normalizeColumnPatch(
                { version: restore.version, columns: restore.columns, applyOrder: true },
                state,
                definitions,
                next?.colId,
            );
        }
        return this.prepare(state, context, false, definitions, next, initial);
    }

    getLayoutSnapshot(): Readonly<ColumnLayoutSnapshot<T>> {
        return this.layout;
    }

    prepareColumnState(
        patch: Readonly<ColumnStatePatch>,
        context: Readonly<ColumnLayoutContext> = this.layout.context,
    ): PreparedColumnTransaction<T> | null {
        this.assertActive();
        const state = this.normalizeColumnPatch(
            patch,
            this.state,
            this.visualDefinitions(),
            this.pivotColumns?.find((column) => column.kind === 'pivotGroup')?.colId ??
                this.hierarchyColumn?.colId,
        );
        return this.prepare(state, context, false);
    }

    private normalizeColumnPatch(
        patch: Readonly<ColumnStatePatch>,
        base: Readonly<ColumnState>,
        definitions: ReadonlyMap<string, Readonly<NormalizedColumn<T>>>,
        hierarchyId?: string,
    ): Readonly<ColumnState> {
        assertRecord(patch, 'Column state patch');
        assertProperties(patch, ['version', 'columns', 'applyOrder'], 'Column state patch');
        if (patch.version !== 1) throw new Error('Unsupported column state version');
        if (patch.applyOrder !== undefined && typeof patch.applyOrder !== 'boolean') {
            throw new Error('Column applyOrder must be a boolean');
        }
        if (patch.columns !== undefined) assertDefinitions(patch.columns);
        const updates = patch.columns ?? [];
        const itemsById = new Map(base.columns.map((item) => [item.colId, item]));
        const seen = new Set<string>();
        const ordered: string[] = [];
        for (const entry of updates) {
            assertRecord(entry, 'Column state item');
            assertProperties(entry, STATE_FIELDS, 'Column state item');
            const current = itemsById.get(entry.colId);
            if (!current) throw new Error(`Unknown column "${String(entry.colId)}"`);
            if (seen.has(entry.colId)) throw new Error(`Duplicate column "${entry.colId}"`);
            seen.add(entry.colId);
            ordered.push(entry.colId);
            const next = {
                colId: current.colId,
                width: entry.width === undefined ? current.width : entry.width,
                isVisible: entry.isVisible === undefined ? current.isVisible : entry.isVisible,
                pinned: entry.pinned === undefined ? current.pinned : entry.pinned,
                flex: entry.flex === undefined ? current.flex : entry.flex,
            };
            if (current.colId === hierarchyId && !next.isVisible)
                throw new Error('The mandatory hierarchy column must remain visible');
            const definition = definitions.get(current.colId);
            if (!definition) throw new Error(`Unknown column "${current.colId}"`);
            validateShared({ ...definition, ...next }, current.colId);
            itemsById.set(entry.colId, Object.freeze(next));
        }
        const order = patch.applyOrder
            ? [
                  ...ordered,
                  ...base.columns.filter((item) => !seen.has(item.colId)).map((item) => item.colId),
              ]
            : base.columns.map((item) => item.colId);
        const items = order.map((id) => {
            const item = itemsById.get(id);
            if (!item) throw new Error(`Unknown column "${id}"`);
            return item;
        });
        if (
            [...definitions.values()].some((column) => column.kind === 'pivotResult') &&
            !items.some(
                (item) => item.isVisible && definitions.get(item.colId)?.kind === 'pivotResult',
            )
        )
            throw new Error('At least one visible measure column is required');
        return sameState(items, base.columns) ? base : freezeState(items);
    }

    prepareColumnRestore(
        state: Readonly<ColumnState>,
        context: Readonly<ColumnLayoutContext> = this.layout.context,
    ): PreparedColumnTransaction<T> | null {
        this.assertActive();
        this.assertCompleteRestore(state, this.state.columns.length);
        return this.prepareColumnState(
            { version: state.version, columns: state.columns, applyOrder: true },
            context,
        );
    }

    private assertCompleteRestore(state: Readonly<ColumnState>, count: number): void {
        assertRecord(state, 'Column state');
        assertProperties(state, ['version', 'columns'], 'Column state');
        assertDefinitions(state.columns);
        if (state.columns.length !== count) throw new Error('Full column state must be complete');
        for (const item of state.columns) {
            assertRecord(item, 'Column state item');
            for (const field of STATE_FIELDS) {
                if (
                    !Object.prototype.hasOwnProperty.call(item, field) ||
                    item[field as keyof ColumnStateItem] === undefined
                ) {
                    throw new Error(`Full column state is missing "${field}"`);
                }
            }
        }
    }

    prepareReset(
        context: Readonly<ColumnLayoutContext> = this.layout.context,
    ): PreparedColumnTransaction<T> | null {
        if (this.pivotColumns)
            return this.prepareColumnRestore(
                freezeState(
                    this.pivotColumns.map((column) =>
                        columnStateItem({
                            ...column,
                            width: column.kind === 'pivotGroup' ? 220 : DEFAULT_WIDTH,
                            isVisible: true,
                            pinned: null,
                            flex: null,
                        }),
                    ),
                ),
                context,
            );
        const initial = this.hierarchyInitialState
            ? freezeState([this.hierarchyInitialState, ...this.initialState.columns])
            : this.initialState;
        return this.prepareColumnRestore(initial, context);
    }

    prepareReflow(context: Readonly<ColumnLayoutContext>): PreparedColumnTransaction<T> | null {
        // Staged definitions are a command, so their pinned widths keep minCenterWidth like
        // `setColumnWidth`; only a container resize may exceed it.
        return this.prepare(this.state, context, this.staged === null);
    }

    assertCanCommit(change: Readonly<PreparedColumnTransaction<T>>): void {
        this.assertActive();
        const prepared = this.prepared.get(change);
        if (!prepared) throw new Error('Foreign or unprepared column transaction');
        if (change.baseVersion !== this.layout.layoutVersion)
            throw new Error('Stale column transaction');
    }

    commitPrepared(change: PreparedColumnTransaction<T>): void {
        this.assertCanCommit(change);
        const prepared = this.prepared.get(change)!;
        this.prepared.delete(change);
        this.state = change.state;
        this.layout = change.layout;
        this.columns = prepared.columns;
        this.columnsById = prepared.columnsById;
        this.hierarchyColumn = prepared.hierarchyColumn;
        this.hierarchyDefinition = prepared.hierarchyDefinition;
        this.hierarchyInitialState = prepared.hierarchyInitialState;
        this.pivotColumns = prepared.pivotColumns;
        this.sourceVisualState = prepared.sourceVisualState;
        this.layoutStale = false;
    }

    private prepare(
        state: Readonly<ColumnState>,
        context: Readonly<ColumnLayoutContext>,
        external: boolean,
        definitions: ReadonlyMap<string, Readonly<NormalizedColumn<T>>> = this.visualDefinitions(),
        hierarchyDefinition: Readonly<NormalizedColumn<T>> | null = this.hierarchyDefinition,
        hierarchyInitialState: Readonly<ColumnStateItem> | null = this.hierarchyInitialState,
        pivotColumns: readonly Readonly<NormalizedColumn<T>>[] | null = this.pivotColumns,
        sourceVisualState: Readonly<ColumnState> | null = this.sourceVisualState,
        source?: Readonly<PivotSourceColumns<T>>,
    ): PreparedColumnTransaction<T> | null {
        this.assertActive();
        if (
            !this.layoutStale &&
            state === this.state &&
            definitions === this.visualDefinitions() &&
            hierarchyDefinition === this.hierarchyDefinition &&
            sameLayoutContext(context, this.layout.context)
        )
            return null;
        const layout = resolveColumnLayout(
            state,
            definitions,
            context,
            this.layout.layoutVersion + 1,
            external,
            this.layout,
            pivotColumns === null ? (this.selectionColumn ?? undefined) : undefined,
        );
        const stateById = new Map(state.columns.map((item) => [item.colId, item]));
        const columns = source
            ? source.columns
            : pivotColumns !== null || this.pivotColumns !== null
              ? this.columns
              : state === this.state
                ? this.columns
                : Object.freeze(
                      this.columns.map((column) => {
                          const item = stateById.get(column.colId);
                          return Object.freeze({ ...column, ...item });
                      }),
                  );
        const change = Object.freeze({
            baseVersion: this.layout.layoutVersion,
            state,
            layout,
        });
        const hierarchyColumn =
            state === this.state && hierarchyDefinition === this.hierarchyDefinition
                ? this.hierarchyColumn
                : hierarchyDefinition
                  ? Object.freeze({
                        ...hierarchyDefinition,
                        ...stateById.get(hierarchyDefinition.colId),
                    })
                  : null;
        const columnsById = source
            ? source.definitions
            : pivotColumns !== null || this.pivotColumns !== null
              ? this.columnsById
              : state === this.state && definitions === this.columnsById
                ? this.columnsById
                : new Map(columns.map((column) => [column.colId, column]));
        if (columnsById !== this.columnsById && hierarchyColumn)
            (columnsById as Map<string, Readonly<NormalizedColumn<T>>>).set(
                hierarchyColumn.colId,
                hierarchyColumn,
            );
        this.prepared.set(change, {
            columns,
            columnsById,
            hierarchyColumn,
            hierarchyDefinition,
            hierarchyInitialState,
            pivotColumns:
                pivotColumns === null
                    ? null
                    : Object.freeze(
                          pivotColumns.map((column) =>
                              Object.freeze({ ...column, ...stateById.get(column.colId) }),
                          ),
                      ),
            sourceVisualState,
        });
        return change;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.selectionColumn = null;
        this.pivotColumns = null;
        this.sourceVisualState = null;
        this.pivotLookup = null;
        this.hierarchyColumn = null;
        this.hierarchyDefinition = null;
        this.hierarchyInitialState = null;
        this.columns = Object.freeze([]);
        this.columnsById = new Map();
        this.processingIndices = new Map();
        this.state = freezeState([]);
        this.initialState = this.state;
        this.prepared = new WeakMap();
        this.preparedDefinitions = new WeakMap();
        this.staged = null;
        this.layoutStale = false;
        this.definitionSources = new Map();
        this.capacityCache = null;
        this.layout = resolveColumnLayout(
            this.state,
            this.columnsById,
            INITIAL_COLUMN_CONTEXT,
            this.layout.layoutVersion + 1,
            true,
        );
    }

    private assertActive(): void {
        if (this.destroyed) throw new Error('Column model has been destroyed');
    }

    getColumns(): readonly Readonly<NormalizedColumn<T>>[] {
        return this.columns;
    }

    getColumnById(colId: string): Readonly<NormalizedColumn<T>> | undefined {
        return this.selectionColumn?.colId === colId
            ? this.selectionColumn
            : this.columnsById.get(colId);
    }

    getSelectionColumn(): Readonly<NormalizedColumn<T>> | null {
        return this.selectionColumn;
    }

    getRenderIndex(colId: string): number | undefined {
        if (this.pivotColumns) {
            const index = this.pivotColumns.findIndex((column) => column.colId === colId);
            return index < 0 ? undefined : index;
        }
        return this.selectionColumn?.colId === colId
            ? this.columns.length + (this.hierarchyColumn ? 1 : 0)
            : this.hierarchyColumn?.colId === colId
              ? this.columns.length
              : this.getProcessingIndex(colId);
    }

    getRenderColumn(index: number): Readonly<NormalizedColumn<T>> | undefined {
        if (this.pivotColumns) return this.pivotColumns[index];
        if (this.hierarchyColumn && index === this.columns.length) return this.hierarchyColumn;
        return index === this.columns.length + (this.hierarchyColumn ? 1 : 0)
            ? (this.selectionColumn ?? undefined)
            : this.columns[index];
    }

    private normalizeHierarchyColumn(
        definition: Readonly<HierarchyColumnDefinition>,
    ): Readonly<NormalizedColumn<T>> {
        assertRecord(definition, 'Hierarchy column definition');
        assertProperties(
            definition,
            [
                'colId',
                'name',
                'width',
                'minWidth',
                'maxWidth',
                'flex',
                'pinned',
                'isMovable',
                'isResizable',
            ],
            'Hierarchy column definition',
        );
        definition = {
            colId: definition.colId,
            name: definition.name,
            width: definition.width,
            minWidth: definition.minWidth,
            maxWidth: definition.maxWidth,
            flex: definition.flex,
            pinned: definition.pinned,
            isMovable: definition.isMovable,
            isResizable: definition.isResizable,
        };
        for (const field of [
            'colId',
            'name',
            'width',
            'minWidth',
            'flex',
            'pinned',
            'isMovable',
            'isResizable',
        ] as const)
            if (definition[field] === undefined)
                throw new Error(`Hierarchy column definition is missing "${field}"`);
        if (typeof definition.colId !== 'string' || !definition.colId.trim())
            throw new Error('Hierarchy column requires a nonblank ID');
        const existing = this.columnsById.get(definition.colId);
        if (
            (existing && existing.kind !== 'hierarchy') ||
            this.selectionColumn?.colId === definition.colId
        )
            throw new Error(`Hierarchy column ID collision "${definition.colId}"`);
        validateShared(definition, definition.colId);
        return Object.freeze({
            kind: 'hierarchy',
            ...definition,
            isVisible: true,
            isEditable: false,
            isFilterable: false,
            isSortable: false,
            cellDataType: 'text',
            ...GENERATED_COLUMN_PRESENTATION,
            valueVersion: 0,
        });
    }

    hasColumn(colId: string): boolean {
        return this.columnsById.has(colId);
    }

    getProcessingIndex(colId: string): number | undefined {
        return this.processingIndices.get(colId);
    }

    getOffsets(): readonly number[] {
        return this.layout.center.offsets;
    }

    getTotalWidth(): number {
        return this.layout.center.totalWidth;
    }

    getColumnCount(): number {
        return this.columns.length;
    }

    getVisibleRange(scrollLeft: number, viewportWidth: number, overscan = 2): IndexRange {
        const columns = this.layout.center.columns;
        const offsets = this.layout.center.offsets;
        const n = columns.length;
        if (!Number.isFinite(scrollLeft) || scrollLeft < 0) {
            throw new Error('scrollLeft must be a finite non-negative number');
        }
        if (!Number.isFinite(viewportWidth) || viewportWidth < 0) {
            throw new Error('viewportWidth must be a finite non-negative number');
        }
        if (!Number.isInteger(overscan) || overscan < 0) {
            throw new Error('column overscan must be a non-negative integer');
        }
        if (n === 0 || viewportWidth === 0) return EMPTY_RANGE;

        const right = scrollLeft + viewportWidth;
        let low = 0;
        let high = n - 1;
        while (low < high) {
            const middle = low + Math.floor((high - low) / 2);
            if (offsets[middle] + columns[middle].width <= scrollLeft) low = middle + 1;
            else high = middle;
        }
        const firstCol = low;
        high = n;
        while (low < high) {
            const middle = low + Math.floor((high - low) / 2);
            if (offsets[middle] < right) low = middle + 1;
            else high = middle;
        }
        const lastCol = Math.max(firstCol, low - 1);

        return {
            first: Math.max(0, firstCol - overscan),
            last: Math.min(n - 1, lastCol + overscan),
        };
    }

    getMaxVisibleColumnCount(viewportWidth: number, overscan = 2): number {
        const offsets = this.layout.center.offsets;
        const n = this.layout.center.columns.length;
        if (!Number.isFinite(viewportWidth) || viewportWidth < 0) {
            throw new Error('viewportWidth must be a finite non-negative number');
        }
        if (!Number.isInteger(overscan) || overscan < 0) {
            throw new Error('column overscan must be a non-negative integer');
        }
        if (n === 0 || viewportWidth === 0) return 0;

        const cached = this.capacityCache;
        if (
            cached?.layoutVersion === this.layout.layoutVersion &&
            cached.width === viewportWidth &&
            cached.overscan === overscan
        )
            return cached.count;

        let rightIndex = 0;
        let maxVisible = 0;

        for (let leftIndex = 0; leftIndex < n; leftIndex++) {
            rightIndex = Math.max(rightIndex, leftIndex);
            const viewportRight = offsets[leftIndex] + viewportWidth;
            while (rightIndex < n && offsets[rightIndex] < viewportRight) {
                rightIndex++;
            }
            maxVisible = Math.max(maxVisible, rightIndex - leftIndex);
        }

        // One safety slot covers a viewport beginning inside the preceding column.
        const count = Math.min(n, maxVisible + overscan * 2 + 1);
        this.capacityCache = {
            layoutVersion: this.layout.layoutVersion,
            width: viewportWidth,
            overscan,
            count,
        };
        return count;
    }
}

const STATE_FIELDS = ['colId', 'width', 'isVisible', 'pinned', 'flex'] as const;

function assertDefaultColDef<T extends object>(defaultColDef: Readonly<BaseColumnDef<T>>): void {
    assertRecord(defaultColDef, 'defaultColDef');
    for (const property of Object.keys(defaultColDef)) {
        if (!SHARED_PROPERTIES.has(property)) {
            throw new Error(`defaultColDef cannot supply "${property}"`);
        }
    }
    validateShared(defaultColDef, 'defaultColDef');
}

/** Validates one definition merged with the defaults and returns its frozen normalized column. */
function normalizeDefinition<T extends object>(
    def: ColumnDef<T>,
    defaultColDef: Readonly<BaseColumnDef<T>> | undefined,
    valueVersion: number,
): Readonly<NormalizedColumn<T>> {
    assertRecord(def, 'Column definition');
    if (def.key !== undefined && typeof def.key !== 'string') {
        throw new Error('Column key must be a string');
    }
    if (def.colId !== undefined && typeof def.colId !== 'string') {
        throw new Error('Column colId must be a non-empty string');
    }
    if (def.key === undefined && (def.colId === undefined || def.valueGetter === undefined)) {
        throw new Error('Computed column requires an explicit colId and valueGetter');
    }
    const colId = def.colId ?? def.key;
    if (typeof colId !== 'string' || colId.trim().length === 0) {
        throw new Error('Column colId must be a non-empty string');
    }

    const shared = { ...defaultColDef };
    for (const [property, value] of Object.entries(def)) {
        if (value !== undefined && SHARED_PROPERTIES.has(property)) {
            Object.assign(shared, { [property]: value });
        }
    }
    validateShared(shared, colId);
    const width = shared.width ?? DEFAULT_WIDTH;
    if (!Number.isFinite(width) || width <= 0) {
        throw new Error(`Column "${String(def.key)}" width must be a positive number`);
    }

    const minWidth = shared.minWidth ?? 40;
    const maxWidth = shared.maxWidth;
    if (width < minWidth || (maxWidth !== undefined && width > maxWidth)) {
        throw new Error(`Column "${colId}" width violates minWidth/maxWidth constraints`);
    }
    const cellDataType = shared.cellDataType ?? 'auto';
    if (!CELL_DATA_TYPES.has(cellDataType)) {
        throw new Error(`Column "${colId}" has an unsupported cellDataType`);
    }

    const isSortable = shared.isSortable ?? false;
    const isResizable = shared.isResizable ?? false;
    const isFilterable = shared.isFilterable ?? false;
    assertBoolean(isSortable, colId, 'isSortable');
    assertBoolean(isResizable, colId, 'isResizable');
    assertBoolean(isFilterable, colId, 'isFilterable');

    const valueGetter = def.valueGetter;
    assertOptionalFunction(valueGetter, colId, 'valueGetter');
    for (const property of FUNCTION_PROPERTIES)
        assertOptionalFunction(shared[property], colId, property);

    return Object.freeze({
        colId,
        key: def.key,
        name: shared.name ?? def.key ?? colId,
        width,
        minWidth,
        maxWidth,
        flex: shared.flex ?? null,
        pinned: shared.pinned ?? null,
        isVisible: shared.isVisible ?? true,
        isMovable: shared.isMovable ?? true,
        cellDataType,
        align: shared.align ?? (cellDataType === 'number' ? 'end' : 'start'),
        cellClass:
            typeof shared.cellClass === 'function'
                ? shared.cellClass
                : normalizeColumnClassTokens(shared.cellClass),
        headerClass: normalizeColumnClassTokens(shared.headerClass, HEADER_STATE_CLASS_TOKENS),
        isSortable,
        isResizable,
        isFilterable,
        isEditable: shared.isEditable ?? false,
        valueParser: shared.valueParser,
        valueValidator: shared.valueValidator,
        valueSetter: shared.valueSetter,
        valueEquals: shared.valueEquals,
        valueVersion,
        valueGetter,
        formatter: shared.formatter,
        comparator: shared.comparator,
        quickFilterTextGetter: shared.quickFilterTextGetter,
        filterPredicate: shared.filterPredicate,
        editor: shared.editor,
        cellEditor: shared.cellEditor,
        cellRenderer: shared.cellRenderer,
        pinnedCellRenderer: shared.pinnedCellRenderer,
    });
}

const FUNCTION_PROPERTIES = [
    'formatter',
    'comparator',
    'quickFilterTextGetter',
    'filterPredicate',
    'editor',
    'cellEditor',
    'cellRenderer',
    'pinnedCellRenderer',
] as const;

/** Properties that decide row values, their order or their membership: changing one reprocesses. */
const PROCESSING_PROPERTIES = [
    'key',
    'valueGetter',
    'cellDataType',
    'isFilterable',
    'formatter',
    'comparator',
    'quickFilterTextGetter',
    'filterPredicate',
] as const;

/** Properties that decide how a cell is edited: changing one ends an edit of that column. */
const EDITING_PROPERTIES = [
    'isEditable',
    'valueParser',
    'valueValidator',
    'valueSetter',
    'valueEquals',
    'editor',
    'cellEditor',
] as const;

export function getMovedColumnPatch(
    state: Readonly<ColumnState>,
    id: string,
    index: number,
): Readonly<ColumnStatePatch> {
    const source = state.columns.findIndex((column) => column.colId === id);
    if (source < 0) throw new Error(`Unknown column "${id}"`);
    if (!Number.isInteger(index) || index < 0 || index >= state.columns.length)
        throw new Error('Column target index is out of range');
    const ids = state.columns.map((column) => column.colId);
    ids.splice(source, 1);
    ids.splice(index, 0, id);
    return { version: 1, applyOrder: true, columns: ids.map((colId) => ({ colId })) };
}

function freezeState(items: readonly Readonly<ColumnStateItem>[]): Readonly<ColumnState> {
    return Object.freeze({
        version: 1,
        columns: Object.freeze(items.map((item) => Object.freeze({ ...item }))),
    });
}

function columnStateItem<T extends object>(
    column: Readonly<NormalizedColumn<T>>,
): Readonly<ColumnStateItem> {
    return Object.freeze({
        colId: column.colId,
        width: column.width,
        isVisible: column.isVisible,
        pinned: column.pinned,
        flex: column.flex,
    });
}

function sameColumnState<T extends object>(
    column: Readonly<NormalizedColumn<T>>,
    item: Readonly<ColumnStateItem>,
): boolean {
    return STATE_FIELDS.every((field) => column[field] === item[field]);
}

/**
 * The column state for replacement definitions: kept items stay where and as they are, removed
 * ones leave, and each added column takes its definition's state after the nearest kept column
 * that precedes it in the new definition order (first, after the hierarchy column, when none does).
 */
/** The state with every width inside its column's minWidth/maxWidth, or the same state. */
function clampWidths<T extends object>(
    state: Readonly<ColumnState>,
    columns: ReadonlyMap<string, Readonly<NormalizedColumn<T>>>,
): Readonly<ColumnState> {
    let clamped = false;
    const items = state.columns.map((item) => {
        const column = columns.get(item.colId);
        if (!column) return item;
        const width = Math.min(
            Math.max(item.width, column.minWidth),
            column.maxWidth ?? Number.POSITIVE_INFINITY,
        );
        if (width === item.width) return item;
        clamped = true;
        return { ...item, width };
    });
    return clamped ? freezeState(items) : state;
}

function placeColumns<T extends object>(
    base: Readonly<ColumnState>,
    columns: readonly Readonly<NormalizedColumn<T>>[],
    previous: ReadonlyMap<string, Readonly<NormalizedColumn<T>>>,
    hierarchyId: string | undefined,
): Readonly<ColumnState> {
    const ids = new Set(columns.map((column) => column.colId));
    const after = new Map<string | null, Readonly<ColumnStateItem>[]>();
    let anchor: string | null = null;
    for (const column of columns) {
        if (previous.has(column.colId)) anchor = column.colId;
        else {
            const list = after.get(anchor) ?? [];
            list.push(columnStateItem(column));
            after.set(anchor, list);
        }
    }
    const items: Readonly<ColumnStateItem>[] = [];
    const leading = after.get(null) ?? [];
    if (hierarchyId === undefined) items.push(...leading);
    for (const item of base.columns) {
        if (item.colId === hierarchyId) {
            items.push(item, ...leading);
            continue;
        }
        if (!ids.has(item.colId)) continue;
        items.push(item, ...(after.get(item.colId) ?? []));
    }
    return freezeState(items);
}

function sameHierarchyDefinition<T extends object>(
    a: Readonly<NormalizedColumn<T>> | null,
    b: Readonly<NormalizedColumn<T>> | null,
): boolean {
    if (a === null || b === null) return a === b;
    return (
        a.colId === b.colId &&
        a.name === b.name &&
        a.width === b.width &&
        a.minWidth === b.minWidth &&
        a.maxWidth === b.maxWidth &&
        a.flex === b.flex &&
        a.pinned === b.pinned &&
        a.isMovable === b.isMovable &&
        a.isResizable === b.isResizable
    );
}

function sameState(
    a: readonly Readonly<ColumnStateItem>[],
    b: readonly Readonly<ColumnStateItem>[],
): boolean {
    return (
        a.length === b.length &&
        a.every((item, index) => STATE_FIELDS.every((field) => item[field] === b[index][field]))
    );
}

function assertProperties(value: object, allowed: readonly string[], name: string): void {
    for (const property of Object.keys(value)) {
        if (!allowed.includes(property))
            throw new Error(`${name} has unknown property "${property}"`);
    }
}

const SHARED_PROPERTIES = new Set([
    'name',
    'width',
    'minWidth',
    'maxWidth',
    'flex',
    'pinned',
    'isVisible',
    'isMovable',
    'cellDataType',
    'align',
    'cellClass',
    'headerClass',
    'isSortable',
    'isResizable',
    'isFilterable',
    'formatter',
    'comparator',
    'quickFilterTextGetter',
    'filterPredicate',
    'editor',
    'cellEditor',
    'cellRenderer',
    'pinnedCellRenderer',
    'isEditable',
    'valueParser',
    'valueValidator',
    'valueSetter',
    'valueEquals',
]);

function assertDefinitions(value: unknown): void {
    if (!Array.isArray(value)) throw new Error('columnDefs must be an array');
}

function assertRecord(value: unknown, name: string): asserts value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(`${name} must be an object`);
    }
}

function validateShared<T extends object>(def: Readonly<BaseColumnDef<T>>, colId: string): void {
    if (
        def.isEditable !== undefined &&
        typeof def.isEditable !== 'boolean' &&
        typeof def.isEditable !== 'function'
    ) {
        throw new Error(`Column "${colId}" isEditable must be a boolean or function`);
    }
    for (const property of ['width', 'minWidth', 'maxWidth'] as const) {
        const value = def[property];
        if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
            throw new Error(`Column "${colId}" ${property} must be a positive number`);
        }
    }
    const min = def.minWidth ?? 40;
    if (def.maxWidth !== undefined && def.maxWidth < min) {
        throw new Error(`Column "${colId}" maxWidth must be at least minWidth`);
    }
    if (
        def.width !== undefined &&
        (def.width < min || (def.maxWidth !== undefined && def.width > def.maxWidth))
    ) {
        throw new Error(`Column "${colId}" width violates minWidth/maxWidth constraints`);
    }
    if (
        def.flex !== undefined &&
        def.flex !== null &&
        (!Number.isFinite(def.flex) || def.flex <= 0)
    ) {
        throw new Error(`Column "${colId}" flex must be a positive number or null`);
    }
    if (
        def.pinned !== undefined &&
        def.pinned !== null &&
        def.pinned !== 'start' &&
        def.pinned !== 'end'
    ) {
        throw new Error(`Column "${colId}" pinned must be start, end or null`);
    }
    if (def.name !== undefined && typeof def.name !== 'string') {
        throw new Error(`Column "${colId}" name must be a string`);
    }
    if (def.cellDataType !== undefined && !CELL_DATA_TYPES.has(def.cellDataType)) {
        throw new Error(`Column "${colId}" has an unsupported cellDataType`);
    }
    if (
        def.align !== undefined &&
        def.align !== 'start' &&
        def.align !== 'center' &&
        def.align !== 'end'
    ) {
        throw new Error(`Column "${colId}" align must be start, center or end`);
    }
    if (
        def.cellClass !== undefined &&
        typeof def.cellClass !== 'function' &&
        !isColumnClass(def.cellClass)
    ) {
        throw new Error(`Column "${colId}" cellClass must be a string, string array or function`);
    }
    if (def.headerClass !== undefined && !isColumnClass(def.headerClass)) {
        throw new Error(`Column "${colId}" headerClass must be a string or string array`);
    }
    for (const property of [
        'isSortable',
        'isResizable',
        'isFilterable',
        'isVisible',
        'isMovable',
    ] as const) {
        if (def[property] !== undefined) assertBoolean(def[property], colId, property);
    }
    for (const property of [
        'formatter',
        'comparator',
        'quickFilterTextGetter',
        'filterPredicate',
        'editor',
        'cellEditor',
        'cellRenderer',
        'pinnedCellRenderer',
        'valueParser',
        'valueValidator',
        'valueSetter',
        'valueEquals',
    ] as const) {
        assertOptionalFunction(def[property], colId, property);
    }
}

function isColumnClass(value: unknown): boolean {
    if (typeof value === 'string') return true;
    if (!Array.isArray(value)) return false;
    for (const entry of value) if (typeof entry !== 'string') return false;
    return true;
}

function assertBoolean(value: unknown, colId: string, name: string): asserts value is boolean {
    if (typeof value !== 'boolean') {
        throw new Error(`Column "${colId}" ${name} must be a boolean`);
    }
}

function assertOptionalFunction(value: unknown, colId: string, name: string): void {
    if (value !== undefined && typeof value !== 'function') {
        throw new Error(`Column "${colId}" ${name} must be a function`);
    }
}
