import type {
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

export interface NormalizedColumn<T extends object> {
    readonly kind?: 'selection' | 'hierarchy';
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

export class ColumnModel<T extends object> {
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
    private prepared = new WeakMap<
        PreparedColumnTransaction<T>,
        {
            readonly columns: readonly Readonly<NormalizedColumn<T>>[];
            readonly columnsById: ReadonlyMap<string, Readonly<NormalizedColumn<T>>>;
            readonly hierarchyColumn: Readonly<NormalizedColumn<T>> | null;
            readonly hierarchyDefinition: Readonly<NormalizedColumn<T>> | null;
            readonly hierarchyInitialState: Readonly<ColumnStateItem> | null;
        }
    >();

    constructor(
        columnDefs: readonly ColumnDef<T>[],
        defaultColDef?: Readonly<BaseColumnDef<T>>,
        selection?: Readonly<{ pinned: 'start' | 'end' }>,
    ) {
        assertDefinitions(columnDefs);
        if (defaultColDef !== undefined) {
            assertRecord(defaultColDef, 'defaultColDef');
            for (const property of Object.keys(defaultColDef)) {
                if (!SHARED_PROPERTIES.has(property)) {
                    throw new Error(`defaultColDef cannot supply "${property}"`);
                }
            }
            validateShared(defaultColDef, 'defaultColDef');
        }
        const columnsById = new Map<string, Readonly<NormalizedColumn<T>>>();
        this.columns = Object.freeze(
            columnDefs.map((def) => {
                assertRecord(def, 'Column definition');
                if (def.key !== undefined && typeof def.key !== 'string') {
                    throw new Error('Column key must be a string');
                }
                if (def.colId !== undefined && typeof def.colId !== 'string') {
                    throw new Error('Column colId must be a non-empty string');
                }
                if (
                    def.key === undefined &&
                    (def.colId === undefined || def.valueGetter === undefined)
                ) {
                    throw new Error('Computed column requires an explicit colId and valueGetter');
                }
                const colId = def.colId ?? def.key;
                if (typeof colId !== 'string' || colId.trim().length === 0) {
                    throw new Error('Column colId must be a non-empty string');
                }
                if (columnsById.has(colId)) {
                    throw new Error(`Duplicate column colId "${colId}"`);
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
                    throw new Error(
                        `Column "${colId}" width violates minWidth/maxWidth constraints`,
                    );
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
                const formatter = shared.formatter;
                const comparator = shared.comparator;
                const quickFilterTextGetter = shared.quickFilterTextGetter;
                const filterPredicate = shared.filterPredicate;
                const editor = shared.editor;
                const cellEditor = shared.cellEditor;
                const cellRenderer = shared.cellRenderer;
                const pinnedCellRenderer = shared.pinnedCellRenderer;
                assertOptionalFunction(valueGetter, colId, 'valueGetter');
                assertOptionalFunction(formatter, colId, 'formatter');
                assertOptionalFunction(comparator, colId, 'comparator');
                assertOptionalFunction(quickFilterTextGetter, colId, 'quickFilterTextGetter');
                assertOptionalFunction(filterPredicate, colId, 'filterPredicate');
                assertOptionalFunction(editor, colId, 'editor');
                assertOptionalFunction(cellEditor, colId, 'cellEditor');
                assertOptionalFunction(cellRenderer, colId, 'cellRenderer');
                assertOptionalFunction(pinnedCellRenderer, colId, 'pinnedCellRenderer');

                const column = Object.freeze({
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
                    isSortable,
                    isResizable,
                    isFilterable,
                    isEditable: shared.isEditable ?? false,
                    valueParser: shared.valueParser,
                    valueValidator: shared.valueValidator,
                    valueSetter: shared.valueSetter,
                    valueEquals: shared.valueEquals,
                    valueVersion: 0,
                    valueGetter,
                    formatter,
                    comparator,
                    quickFilterTextGetter,
                    filterPredicate,
                    editor,
                    cellEditor,
                    cellRenderer,
                    pinnedCellRenderer,
                });
                columnsById.set(colId, column);
                return column;
            }),
        );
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
                  name: 'Row selection',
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
            this.columnsById,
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
        const initial = this.hierarchyInitialState
            ? freezeState([this.hierarchyInitialState, ...this.initialState.columns])
            : this.initialState;
        return this.prepareColumnRestore(initial, context);
    }

    prepareReflow(context: Readonly<ColumnLayoutContext>): PreparedColumnTransaction<T> | null {
        return this.prepare(this.state, context, true);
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
    }

    private prepare(
        state: Readonly<ColumnState>,
        context: Readonly<ColumnLayoutContext>,
        external: boolean,
        definitions: ReadonlyMap<string, Readonly<NormalizedColumn<T>>> = this.columnsById,
        hierarchyDefinition: Readonly<NormalizedColumn<T>> | null = this.hierarchyDefinition,
        hierarchyInitialState: Readonly<ColumnStateItem> | null = this.hierarchyInitialState,
    ): PreparedColumnTransaction<T> | null {
        this.assertActive();
        if (
            state === this.state &&
            definitions === this.columnsById &&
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
            this.selectionColumn ?? undefined,
        );
        const stateById = new Map(state.columns.map((item) => [item.colId, item]));
        const columns =
            state === this.state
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
        const columnsById =
            state === this.state && definitions === this.columnsById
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
        });
        return change;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.selectionColumn = null;
        this.hierarchyColumn = null;
        this.hierarchyDefinition = null;
        this.hierarchyInitialState = null;
        this.columns = Object.freeze([]);
        this.columnsById = new Map();
        this.processingIndices = new Map();
        this.state = freezeState([]);
        this.initialState = this.state;
        this.prepared = new WeakMap();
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
        return this.selectionColumn?.colId === colId
            ? this.columns.length + (this.hierarchyColumn ? 1 : 0)
            : this.hierarchyColumn?.colId === colId
              ? this.columns.length
              : this.getProcessingIndex(colId);
    }

    getRenderColumn(index: number): Readonly<NormalizedColumn<T>> | undefined {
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
