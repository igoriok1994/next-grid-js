import { createClientDataView, type ClientDataResult } from '../data/client/ClientDataPipeline.ts';
import {
    DEFAULT_PAGE_SIZE,
    createPaginationProjection,
} from '../data/client/ClientSidePagination.ts';
import {
    ColumnModel,
    getMovedColumnPatch,
    type PreparedColumnTransaction,
} from '../model/ColumnModel.ts';
import type { ColumnLayoutContext, ColumnLayoutSnapshot } from '../model/ColumnLayout.ts';
import { distributeColumnWidths } from '../model/ColumnLayout.ts';
import { ClientSideRowModel, DirectRowModel } from '../model/RowModel.ts';
import { GridValueError, ValueService } from '../model/ValueService.ts';
import { RowIdentityModel, RowIdentityError } from '../model/RowIdentityModel.ts';
import type { NormalizedRowIdentity } from '../model/RowIdentityModel.ts';
import { assertAlignment } from '../rendering/ViewportNavigation.ts';
import { FocusModel } from '../model/FocusModel.ts';
import type {
    GridErrorEvent,
    GridEventMap,
    GridEventSource,
    GridEventType,
    GridState,
    GridStatePatch,
    LegacyGridState,
    ColumnState,
    ColumnStatePatch,
    ColumnPin,
    RowSource,
    RowAddress,
    CellAddress,
    ScrollAlignment,
    FocusPosition,
    FocusOptions,
} from '../types.ts';
import { GridEventService } from './GridEventService.ts';
import { GridStateModel, splitGridStateInput, type GridStateChange } from './GridStateModel.ts';

type OwnedRowModel<T extends object> = ClientSideRowModel<T> | DirectRowModel<T>;

export interface GridPresentationCandidate<T extends object> {
    readonly state: Readonly<LegacyGridState>;
    readonly layout: Readonly<ColumnLayoutSnapshot<T>>;
    readonly rowCount: number;
    readonly totalRowCount: number;
    readonly sourceRowCount: number;
}

interface PreparedPresentation<T extends object> extends GridPresentationCandidate<T> {
    readonly commit?: () => void;
}

export interface GridCommandPipelineHooks<T extends object> {
    readonly assertActive?: () => void;
    readonly onRowModelChanged?: (rowModel: OwnedRowModel<T>) => void;
    readonly resetScrollTop: () => void;
    readonly updatePresentation: (state: Readonly<GridState>) => void;
    readonly scheduleRender: () => void;
    readonly ensureVisible?: (request: Readonly<VisibilityRequest>) => boolean;
    readonly canFocus?: (position: NonNullable<FocusPosition>) => boolean;
    readonly focusDom?: () => void;
    readonly captureColumnContext?: (rowCount: number) => Readonly<ColumnLayoutContext>;
    readonly measureColumnWidths?: (ids: readonly string[]) => readonly number[];
    readonly preparePresentation?: (
        candidate: Readonly<GridPresentationCandidate<T>>,
    ) => () => void;
}

export interface VisibilityRequest {
    readonly displayIndex?: number;
    readonly colId?: string;
    readonly alignment: ScrollAlignment;
    readonly header?: boolean;
}

export interface GridCommandPipelineOptions<T extends object> {
    readonly rowModel: OwnedRowModel<T>;
    readonly rowIdGetter?: (row: T, sourceIndex: number) => string;
    readonly rowIdentity?: Readonly<NormalizedRowIdentity<T>> | null;
    readonly identityRequired?: boolean;
    readonly identityModel?: RowIdentityModel<T>;
    readonly createUUID?: () => string;
    readonly stateModel: GridStateModel;
    readonly columnModel: ColumnModel<T>;
    readonly valueService: ValueService<T>;
    readonly eventService: GridEventService;
    readonly hooks: GridCommandPipelineHooks<T>;
    readonly initialColumns?: Readonly<ColumnState>;
}

export interface GridCommandVersions {
    readonly focusVersion: number;
    readonly transactionVersion: number;
    readonly modelVersion: number;
    readonly processingVersion: number;
    readonly layoutVersion: number;
}

export class GridCommandPipeline<T extends object> {
    private readonly focusModel = new FocusModel();
    private rowModelRevision = 0;
    private focusRowModelRevision = -1;
    private focusDataVersion = -1;
    private focusMappingVersion = -1;
    private rowModel: OwnedRowModel<T>;
    private rowIdGetter?: (row: T, sourceIndex: number) => string;
    private identityConfig: Readonly<NormalizedRowIdentity<T>> | null;
    private readonly identityRequired: boolean;
    private createUUID?: () => string;
    private identityModel: RowIdentityModel<T> | null;
    private readonly stateModel: GridStateModel;
    private readonly columnModel: ColumnModel<T>;
    private readonly valueService: ValueService<T>;
    private readonly eventService: GridEventService;
    private readonly hooks: GridCommandPipelineHooks<T>;
    private readonly initialColumns?: Readonly<ColumnState>;
    private transactionVersion = 0;
    private modelVersion = 0;
    private processingVersion = 0;
    private valueProcessing = false;
    private menuProviderActive = false;
    private readonly valueDeliveryFailures = new WeakSet<AggregateError>();
    private eventDispatchDepth = 0;
    private destroyed = false;

    constructor(options: GridCommandPipelineOptions<T>) {
        this.rowModel = options.rowModel;
        this.rowIdGetter = options.rowIdGetter;
        this.identityConfig =
            options.rowIdentity ??
            (options.rowIdGetter
                ? Object.freeze({
                      kind: 'getter',
                      getRowId: options.rowIdGetter,
                      sourceProvided: false,
                  })
                : null);
        this.identityRequired = options.identityRequired ?? false;
        this.createUUID = options.createUUID;
        this.identityModel = options.identityModel ?? null;
        this.stateModel = options.stateModel;
        this.columnModel = options.columnModel;
        this.valueService = options.valueService;
        this.eventService = options.eventService;
        this.hooks = options.hooks;
        this.initialColumns = options.initialColumns;
    }

    initialize(): Readonly<GridState> {
        const identity = this.prepareIdentity(this.rowModel, this.identityModel);
        let state = this.stateModel.getSnapshot();
        if (!(this.rowModel instanceof ClientSideRowModel)) {
            const count = this.captureDisplayedRowCount();
            const columns = this.prepareColumns(this.initialColumns, count);
            const presentation = this.preparePresentation(state, columns, count);
            if (columns) this.columnModel.commitPrepared(columns);
            presentation.commit?.();
            this.commitIdentity(identity);
            return this.getState();
        }

        const result = this.createClientView(this.rowModel, state, 'stateRestore');
        const columns = this.prepareColumns(this.initialColumns, result.view.windowLength);
        const change = !paginationStatesEqual(state.pagination, result.pagination)
            ? this.stateModel.preparePatch({
                  version: 1,
                  pagination: result.pagination,
              })
            : null;
        if (change) state = change.state;
        const presentation = this.preparePresentation(
            state,
            columns,
            result.view.windowLength,
            result.view.totalRowCount,
        );
        if (change) this.stateModel.commitPrepared(change);
        this.rowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
        if (columns) this.columnModel.commitPrepared(columns);
        presentation.commit?.();
        this.commitIdentity(identity);
        return this.getState();
    }

    getIdentityModel(): RowIdentityModel<T> {
        if (!this.identityModel) throw new Error('Grid row identity is not initialized');
        return this.identityModel;
    }

    getFocusPosition(): Readonly<FocusPosition> {
        return this.focusModel.getCommittedFocus();
    }

    isFocusProjectionCurrent(): boolean {
        const focus = this.getFocusPosition();
        return (
            focus?.kind !== 'cell' ||
            (this.focusRowModelRevision === this.rowModelRevision &&
                this.focusDataVersion === this.rowModel.getDataVersion() &&
                this.focusMappingVersion === this.rowModel.getMappingVersion())
        );
    }

    setFocusedCell(
        cell: Readonly<CellAddress> | null,
        options: Readonly<FocusOptions> = {},
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        const normalized = normalizeFocusOptions(options);
        if (cell === null) return this.commitFocus(null, normalized, source);
        if (
            typeof cell !== 'object' ||
            Array.isArray(cell) ||
            Object.keys(cell).some((key) => key !== 'row' && key !== 'colId')
        )
            throw new Error('Cell address must contain only row and colId');
        this.assertVisibleColumn(cell.colId);
        const displayIndex = this.resolveRowAddress(cell.row, true);
        if (displayIndex === undefined) return false;
        let rowId: string | null;
        try {
            rowId = this.runValueProcessing(() => {
                const index = this.rowModel.getSourceIndex(displayIndex)!;
                const data = this.rowModel.getSourceRow(index);
                if (data === undefined) return null;
                return this.getIdentityModel().hasExplicitIdentity()
                    ? (this.getIdentityModel().getRowId(index, data) ?? null)
                    : String(index);
            });
        } catch (error) {
            if (error instanceof RowIdentityError) this.emitValueError(error, source);
            throw error;
        }
        return this.commitFocus(
            { kind: 'cell', displayIndex, rowId, colId: cell.colId },
            normalized,
            source,
        );
    }

    setFocusedHeader(
        colId: string,
        options: Readonly<FocusOptions> = {},
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        const normalized = normalizeFocusOptions(options);
        this.assertVisibleColumn(colId);
        return this.commitFocus({ kind: 'header', colId }, normalized, source);
    }

    private commitFocus(
        focus: Readonly<FocusPosition>,
        options: Required<FocusOptions>,
        source: GridEventSource,
    ): boolean {
        const change = this.focusModel.prepareFocus(focus);
        if (focus) {
            if (!this.hooks.canFocus) throw new Error('Grid focus bridge is not configured');
            if (!this.hooks.canFocus(focus)) return false;
            if (
                options.ensureVisible &&
                !this.requestVisibility({
                    colId: focus.colId,
                    displayIndex: focus.kind === 'cell' ? focus.displayIndex : undefined,
                    header: focus.kind === 'header',
                    alignment: 'nearest',
                })
            )
                return false;
        }
        if (change) {
            this.focusModel.commitPrepared(change);
            this.transactionVersion++;
            this.hooks.scheduleRender();
        }
        this.focusRowModelRevision = focus?.kind === 'cell' ? this.rowModelRevision : -1;
        this.focusDataVersion = this.rowModel.getDataVersion();
        this.focusMappingVersion = this.rowModel.getMappingVersion();
        if (options.focusDom && this.hooks.focusDom) {
            // Native focus handlers run synchronously and must obey the same transaction guard.
            this.eventDispatchDepth++;
            try {
                this.hooks.focusDom();
            } finally {
                this.eventDispatchDepth--;
            }
        }
        if (change)
            this.emitEvents([
                Object.freeze({
                    type: 'focusChanged',
                    source,
                    state: this.getState(),
                    transactionVersion: this.transactionVersion,
                    modelVersion: this.modelVersion,
                    layoutVersion: this.columnModel.getLayoutSnapshot().layoutVersion,
                    focusVersion: this.focusModel.getVersion(),
                    focus: change.focus,
                    previousFocus: change.previousFocus,
                }),
            ]);
        return true;
    }

    resolveRowId(id: string): number | undefined {
        this.assertCanMutate();
        try {
            return this.runValueProcessing(() => this.getIdentityModel().getDisplayIndexById(id));
        } catch (error) {
            if (error instanceof RowIdentityError) this.emitValueError(error);
            throw error;
        }
    }

    resolveRowAddress(address: Readonly<RowAddress>, allowUnavailable = false): number | undefined {
        this.assertCanMutate();
        if (typeof address !== 'object' || address === null || Array.isArray(address))
            throw new Error('Row address must contain a display index or row identity');
        const keys = Object.keys(address);
        if (keys.length !== 1 || (keys[0] !== 'displayIndex' && keys[0] !== 'rowId'))
            throw new Error('Row address requires exactly one display index or row identity');
        if (keys[0] === 'rowId') {
            if (typeof address.rowId !== 'string' || address.rowId.length === 0)
                throw new Error('Row address identity must be nonempty');
            if (!this.getIdentityModel().hasExplicitIdentity())
                throw new Error(
                    'Row identity addressing is not supported without an identity strategy',
                );
            return this.resolveRowId(address.rowId);
        }
        const index = address.displayIndex;
        if (!Number.isSafeInteger(index) || index === undefined || index < 0)
            throw new Error('Row address requires a non-negative safe display index');
        return this.runValueProcessing(() => {
            const sourceIndex = this.rowModel.getSourceIndex(index);
            if (sourceIndex === undefined) return undefined;
            if (!allowUnavailable && this.rowModel.getSourceRow(sourceIndex) === undefined)
                return undefined;
            return index;
        });
    }

    ensureRowVisible(
        address: Readonly<RowAddress>,
        alignment: ScrollAlignment = 'nearest',
    ): boolean {
        this.assertCanMutate();
        assertAlignment(alignment);
        const displayIndex = this.resolveRowAddress(address);
        return displayIndex !== undefined && this.requestVisibility({ displayIndex, alignment });
    }

    ensureColumnVisible(colId: string, alignment: ScrollAlignment = 'nearest'): boolean {
        this.assertCanMutate();
        assertAlignment(alignment);
        this.assertVisibleColumn(colId);
        return this.requestVisibility({ colId, alignment });
    }

    ensureCellVisible(
        cell: Readonly<CellAddress>,
        alignment: ScrollAlignment = 'nearest',
    ): boolean {
        this.assertCanMutate();
        assertAlignment(alignment);
        if (
            typeof cell !== 'object' ||
            cell === null ||
            Array.isArray(cell) ||
            Object.keys(cell).some((key) => key !== 'row' && key !== 'colId')
        )
            throw new Error('Cell address must contain only row and colId');
        this.assertVisibleColumn(cell.colId);
        const displayIndex = this.resolveRowAddress(cell.row);
        return (
            displayIndex !== undefined &&
            this.requestVisibility({ displayIndex, colId: cell.colId, alignment })
        );
    }

    private requestVisibility(request: Readonly<VisibilityRequest>): boolean {
        if (!this.hooks.ensureVisible) throw new Error('Grid visibility bridge is not configured');
        return this.hooks.ensureVisible(Object.freeze(request));
    }

    private assertVisibleColumn(colId: string): void {
        if (typeof colId !== 'string' || colId.length === 0)
            throw new Error('Visibility requires a nonempty column ID');
        const column = this.columnModel.getColumnById(colId);
        if (!column || !column.isVisible) throw new Error(`Unknown or hidden column "${colId}"`);
    }

    getState(): Readonly<GridState> {
        return Object.freeze({
            ...this.stateModel.getSnapshot(),
            version: 2,
            columns: this.columnModel.getColumnState(),
        });
    }

    applyColumnState(state: Readonly<ColumnState>, source: GridEventSource): void {
        this.applyStatePatch({ version: 2, columns: state }, source);
    }

    applyColumnStatePatch(patch: Readonly<ColumnStatePatch>, source: GridEventSource): void {
        this.assertCanMutate();
        const previousState = this.getState();
        const count = this.captureDisplayedRowCount();
        const columns = this.columnModel.prepareColumnState(
            patch,
            this.captureColumnContext(count),
        );
        if (!columns || columns.state === previousState.columns) return;
        const presentation = this.preparePresentation(
            this.stateModel.getCommittedState(),
            columns,
            count,
        );
        this.columnModel.commitPrepared(columns);
        this.finishMutation(
            source,
            this.stateModel.getCommittedState(),
            null,
            columns,
            previousState,
            false,
            presentation,
        );
    }

    resetColumnState(source: GridEventSource): void {
        this.assertCanMutate();
        const columns = this.columnModel.prepareReset(
            this.captureColumnContext(this.captureDisplayedRowCount()),
        );
        if (columns) this.applyColumnState(columns.state, source);
    }

    setColumnWidth(colId: string, width: number, source: GridEventSource): void {
        this.applyColumnStatePatch({ version: 1, columns: [{ colId, width, flex: null }] }, source);
    }

    setColumnVisibility(colId: string, isVisible: boolean, source: GridEventSource): void {
        this.applyColumnStatePatch({ version: 1, columns: [{ colId, isVisible }] }, source);
    }

    moveColumn(colId: string, targetIndex: number, source: GridEventSource): void {
        this.assertCanMutate();
        const column = this.columnModel.getColumnById(colId);
        if (!column) throw new Error(`Unknown column "${colId}"`);
        if (!column.isMovable) throw new Error(`Column "${colId}" is not movable`);
        this.applyColumnStatePatch(
            getMovedColumnPatch(this.columnModel.getColumnState(), colId, targetIndex),
            source,
        );
    }

    setColumnFlex(colId: string, flex: number | null, source: GridEventSource): void {
        this.applyColumnStatePatch({ version: 1, columns: [{ colId, flex }] }, source);
    }

    setColumnPinned(colId: string, pinned: ColumnPin, source: GridEventSource): void {
        this.applyColumnStatePatch({ version: 1, columns: [{ colId, pinned }] }, source);
    }

    sizeColumnsToFit(ids: readonly string[] | undefined, source: GridEventSource): void {
        this.assertCanMutate();
        const context = this.captureColumnContext(this.captureDisplayedRowCount());
        if (!context.isMeasurable && ids?.length !== 0)
            throw new Error('Column fit requires a measurable viewport');
        const layout =
            this.columnModel.prepareReflow(context)?.layout ?? this.columnModel.getLayoutSnapshot();
        const targets = this.validateSizingIds(
            ids ?? layout.center.columns.map((column) => column.colId),
        );
        if (targets.length === 0) return;
        const selected = new Set(targets.map((column) => column.colId));
        if (targets.some((column) => !column.isVisible || column.pinned !== null))
            throw new Error('Column fit targets must be visible and unpinned');
        const fixed = layout.center.columns
            .filter((column) => !selected.has(column.colId))
            .reduce((sum, column) => sum + column.width, 0);
        const widths = distributeColumnWidths(
            targets.map((column) => ({
                weight:
                    layout.center.columns.find((item) => item.colId === column.colId)?.width ??
                    column.width,
                minWidth: column.minWidth,
                maxWidth: column.maxWidth,
            })),
            Math.max(0, layout.center.clipWidth - fixed),
            true,
        );
        this.applyColumnStatePatch(
            {
                version: 1,
                columns: targets.map((column, index) => ({
                    colId: column.colId,
                    width:
                        Math.abs(widths[index] - column.width) < 1e-7
                            ? column.width
                            : widths[index],
                    flex: null,
                })),
            },
            source,
        );
    }

    autoSizeColumns(ids: readonly string[], source: GridEventSource): void {
        this.assertCanMutate();
        const targets = this.validateSizingIds(ids);
        if (targets.length === 0) return;
        const measure = this.hooks.measureColumnWidths;
        if (!measure) throw new Error('Column autosize requires a grid measurement owner');
        let widths: readonly number[];
        try {
            widths = this.runValueProcessing(() => measure(ids));
        } catch (error) {
            if (error instanceof GridValueError) this.emitValueError(error, source);
            throw error;
        }
        if (
            widths.length !== targets.length ||
            widths.some((width) => !Number.isFinite(width) || width < 0)
        ) {
            throw new Error('Column measurement returned invalid widths');
        }
        this.applyColumnStatePatch(
            {
                version: 1,
                columns: targets.map((column, index) => ({
                    colId: column.colId,
                    width: Math.max(
                        column.minWidth,
                        Math.min(column.maxWidth ?? Infinity, widths[index]),
                    ),
                    flex: null,
                })),
            },
            source,
        );
    }

    private validateSizingIds(
        ids: readonly string[],
    ): readonly Readonly<ReturnType<ColumnModel<T>['getColumns']>[number]>[] {
        if (!Array.isArray(ids)) throw new Error('Column sizing IDs must be an array');
        const seen = new Set<string>();
        return ids.map((id) => {
            const column = this.columnModel.getColumnById(id);
            if (!column) throw new Error(`Unknown column "${id}"`);
            if (seen.has(id)) throw new Error(`Duplicate column "${id}"`);
            seen.add(id);
            return column;
        });
    }

    private captureDisplayedRowCount(): number {
        return this.runValueProcessing(() => this.rowModel.getDisplayedRowCount());
    }

    getRowModel(): OwnedRowModel<T> {
        return this.rowModel;
    }

    getVersions(): Readonly<GridCommandVersions> {
        return Object.freeze({
            focusVersion: this.focusModel.getVersion(),
            transactionVersion: this.transactionVersion,
            modelVersion: this.modelVersion,
            processingVersion: this.processingVersion,
            layoutVersion: this.columnModel.getLayoutSnapshot().layoutVersion,
        });
    }

    setRowData(rowData: readonly T[]): void {
        this.assertCanMutate();
        const nextRowModel = new ClientSideRowModel(rowData, this.rowIdGetter);
        const identity = this.prepareIdentity(nextRowModel);
        const state = this.stateModel.getSnapshot();
        const result = this.createClientView(nextRowModel, state, 'api');
        const stateChange = paginationStatesEqual(state.pagination, result.pagination)
            ? null
            : this.stateModel.preparePatch({
                  version: 1,
                  pagination: result.pagination,
              });
        const columns = this.prepareColumns(undefined, result.view.windowLength);
        const presentation = this.preparePresentation(
            stateChange?.state ?? state,
            columns,
            result.view.windowLength,
            result.view.totalRowCount,
            nextRowModel,
        );
        nextRowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
        if (stateChange) this.stateModel.commitPrepared(stateChange);
        this.replaceRowModel(nextRowModel);
        this.commitIdentity(identity);
        if (columns) this.columnModel.commitPrepared(columns);
        if (stateChange?.paginationChanged) this.hooks.resetScrollTop();
        this.finishMutation(
            'api',
            stateChange?.state ?? state,
            stateChange,
            null,
            undefined,
            true,
            presentation,
        );
    }

    setRowSource(rowSource: RowSource<T>): void {
        this.assertCanMutate();
        const nextRowModel = new DirectRowModel(rowSource, this.rowIdGetter);
        const identity = this.prepareIdentity(nextRowModel);
        const stateChange = this.stateModel.preparePatch({
            version: 1,
            sort: [],
            filters: {},
            quickFilter: '',
            pagination: { enabled: false, page: 0, pageSize: DEFAULT_PAGE_SIZE },
        });
        const count = this.runValueProcessing(() => nextRowModel.getDisplayedRowCount());
        const columns = this.prepareColumns(undefined, count);
        const presentation = this.preparePresentation(
            stateChange?.state ?? this.stateModel.getCommittedState(),
            columns,
            count,
            count,
            nextRowModel,
        );
        this.replaceRowModel(nextRowModel);
        this.commitIdentity(identity);
        if (stateChange) this.stateModel.commitPrepared(stateChange);
        if (columns) this.columnModel.commitPrepared(columns);
        if (stateChange) this.hooks.resetScrollTop();
        this.finishMutation(
            'api',
            stateChange?.state ?? this.stateModel.getSnapshot(),
            stateChange,
            null,
            undefined,
            true,
            presentation,
        );
    }

    refreshRows(): void {
        this.assertCanMutate();
        const identity = this.prepareIdentity(
            this.rowModel,
            null,
            this.rowModel.getDataVersion() + 1,
        );
        let stateChange: GridStateChange | null = null;
        let result: Readonly<ClientDataResult> | null = null;
        if (this.rowModel instanceof ClientSideRowModel) {
            const state = this.stateModel.getSnapshot();
            result = this.createClientView(this.rowModel, state, 'api');
            if (!paginationStatesEqual(state.pagination, result.pagination)) {
                stateChange = this.stateModel.preparePatch({
                    version: 1,
                    pagination: result.pagination,
                });
            }
        }
        const count = result?.view.windowLength ?? this.captureDisplayedRowCount();
        const columns = this.prepareColumns(undefined, count);
        const presentation = this.preparePresentation(
            stateChange?.state ?? this.stateModel.getCommittedState(),
            columns,
            count,
            result?.view.totalRowCount,
        );
        if (result && this.rowModel instanceof ClientSideRowModel)
            this.rowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
        if (stateChange) this.stateModel.commitPrepared(stateChange);
        if (columns) this.columnModel.commitPrepared(columns);
        this.rowModel.invalidate();
        this.commitIdentity(identity);
        if (stateChange?.paginationChanged) this.hooks.resetScrollTop();
        this.finishMutation(
            'api',
            stateChange?.state ?? this.stateModel.getSnapshot(),
            stateChange,
            null,
            undefined,
            true,
            presentation,
        );
    }

    applyStatePatch(state: Readonly<GridStatePatch>, source: GridEventSource): void {
        this.assertCanMutate();
        const input = splitGridStateInput(state);
        // Shape/identity/width failures must precede expensive row callbacks.
        if (input.columns !== undefined) this.columnModel.prepareColumnRestore(input.columns);
        const previousState = this.getState();
        const requestedChange = this.stateModel.preparePatch(input.processing);
        let change = requestedChange;
        let commitRows: (() => void) | null = null;
        let finalRowCount = this.captureDisplayedRowCount();
        let totalRowCount: number | undefined;
        if (requestedChange && this.rowModel instanceof ClientSideRowModel) {
            const rowModel = this.rowModel;
            const paginationOnly =
                requestedChange.paginationChanged &&
                !requestedChange.sortChanged &&
                !requestedChange.filterChanged;
            if (paginationOnly) {
                const projection = createPaginationProjection(
                    this.rowModel.getTotalRowCount(),
                    requestedChange.state.pagination,
                );
                const normalizedChange = this.normalizePaginationChange(
                    requestedChange,
                    projection.pagination,
                );
                change = normalizedChange;
                finalRowCount = projection.windowLength;
                totalRowCount = this.rowModel.getTotalRowCount();
                if (change)
                    commitRows = (): void => {
                        rowModel.commitPaginationWindow(
                            projection.windowStart,
                            projection.windowLength,
                            ++this.processingVersion,
                        );
                    };
            } else {
                const result = this.createClientView(this.rowModel, requestedChange.state, source);
                const normalizedChange = this.normalizePaginationChange(
                    requestedChange,
                    result.pagination,
                );
                change = normalizedChange;
                finalRowCount = result.view.windowLength;
                totalRowCount = result.view.totalRowCount;
                if (change)
                    commitRows = (): void => {
                        rowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
                    };
            }
        }
        const columns = this.prepareColumns(input.columns, finalRowCount);
        const columnChange = columns?.state !== previousState.columns ? columns : null;
        if (!change && !columnChange) return;
        const presentation = this.preparePresentation(
            change?.state ?? this.stateModel.getCommittedState(),
            columns,
            finalRowCount,
            totalRowCount,
        );
        // Every fallible candidate is prepared before the first commit; no user callback here.
        commitRows?.();
        if (change) this.stateModel.commitPrepared(change);
        if (columns) this.columnModel.commitPrepared(columns);
        if (change && (change.sortChanged || change.filterChanged || change.paginationChanged)) {
            this.hooks.resetScrollTop();
        }
        this.finishMutation(
            source,
            change?.state ?? this.stateModel.getCommittedState(),
            change,
            columnChange,
            previousState,
            change !== null,
            presentation,
        );
    }

    runValueProcessing<R>(operation: () => R): R {
        if (this.valueProcessing) {
            throw new Error('Nested grid value processing is not supported');
        }
        this.valueProcessing = true;
        try {
            return operation();
        } finally {
            this.valueProcessing = false;
        }
    }

    runMenuProvider<R>(operation: () => R): R {
        this.assertCanMutate();
        this.menuProviderActive = true;
        try {
            return operation();
        } finally {
            this.menuProviderActive = false;
        }
    }

    emitMenuError(
        operation: 'columnMenuProvider' | 'columnMenuAction' | 'columnMenuCommand',
        colId: string,
        cause: unknown,
    ): void {
        if (this.destroyed) return;
        // Preserve the original aggregate without reporting an already delivered value error twice.
        if (cause instanceof AggregateError && this.valueDeliveryFailures.has(cause)) throw cause;
        const error = cause instanceof Error ? cause : new Error(String(cause));
        const event: GridErrorEvent = Object.freeze({
            type: 'error',
            source: 'ui',
            state: this.getState(),
            transactionVersion: this.transactionVersion,
            modelVersion: this.modelVersion,
            layoutVersion: this.columnModel.getLayoutSnapshot().layoutVersion,
            operation,
            colId,
            message: error.message,
        });
        try {
            this.emitEvents([event]);
        } catch (listenerError) {
            throw new AggregateError(
                [error, listenerError],
                'Grid menu callback and error listener delivery failed',
            );
        }
    }

    emitValueError(
        error: GridValueError | RowIdentityError,
        source: GridEventSource = 'api',
    ): void {
        this.emitValueErrors([error], source);
    }

    emitValueErrors(
        errors: readonly (GridValueError | RowIdentityError)[],
        source: GridEventSource = 'api',
    ): void {
        if (errors.length === 0) return;
        // A failing listener must not suppress later, already-deduplicated cell errors.
        const state = this.getState();
        const events: readonly GridErrorEvent[] = errors.map((error) =>
            Object.freeze({
                type: 'error',
                source,
                state,
                transactionVersion: this.transactionVersion,
                modelVersion: this.modelVersion,
                layoutVersion: this.columnModel.getLayoutSnapshot().layoutVersion,
                message: error.message,
                operation: error.operation,
                colId: error.colId,
                sourceIndices: error.sourceIndices,
            }),
        );
        try {
            this.emitEvents(events);
        } catch (listenerError) {
            const failure = new AggregateError(
                [...errors, listenerError],
                'Grid value processing and error listener delivery failed',
            );
            this.valueDeliveryFailures.add(failure);
            throw failure;
        }
    }

    assertCanDestroy(): void {
        if (this.menuProviderActive) throw new Error('Cannot mutate grid during menu provider');
        if (this.eventDispatchDepth > 0) {
            throw new Error('Cannot mutate grid during event dispatch');
        }
        if (this.valueProcessing) {
            throw new Error('Cannot mutate grid during value processing');
        }
    }

    destroy(): void {
        this.assertCanDestroy();
        if (this.destroyed) return;
        this.destroyed = true;
        this.focusModel.destroy();
        this.focusRowModelRevision = -1;
        this.identityModel?.destroy();
        this.identityModel = null;
        this.identityConfig = null;
        this.rowIdGetter = undefined;
        this.createUUID = undefined;
        // Release source rows, accepted mappings, and validation buffers even if Grid is retained.
        this.replaceRowModel(new ClientSideRowModel<T>([]));
    }

    private finishMutation(
        source: GridEventSource,
        _state: Readonly<LegacyGridState>,
        change?: GridStateChange | null,
        columns?: PreparedColumnTransaction<T> | null,
        previousState?: Readonly<GridState>,
        rowMutation = true,
        presentation?: Readonly<PreparedPresentation<T>>,
    ): void {
        if (presentation?.commit) presentation.commit();
        else this.hooks.updatePresentation(this.getState());
        this.hooks.scheduleRender();
        this.emitMutation(source, change, columns, previousState, rowMutation, presentation);
    }

    private captureColumnContext(rowCount: number): Readonly<ColumnLayoutContext> {
        return (
            this.hooks.captureColumnContext?.(rowCount) ??
            this.columnModel.getLayoutSnapshot().context
        );
    }

    private prepareColumns(
        state: Readonly<ColumnState> | undefined,
        rowCount: number,
    ): PreparedColumnTransaction<T> | null {
        const context = this.captureColumnContext(rowCount);
        const columns =
            state === undefined
                ? this.columnModel.prepareReflow(context)
                : this.columnModel.prepareColumnRestore(state, context);
        return columns;
    }

    private preparePresentation(
        state: Readonly<LegacyGridState>,
        columns: PreparedColumnTransaction<T> | null,
        rowCount: number,
        totalRowCount?: number,
        model = this.rowModel,
    ): Readonly<PreparedPresentation<T>> {
        const candidate = Object.freeze({
            state,
            layout: columns?.layout ?? this.columnModel.getLayoutSnapshot(),
            rowCount,
            totalRowCount:
                totalRowCount ??
                (model instanceof ClientSideRowModel ? model.getTotalRowCount() : rowCount),
            sourceRowCount:
                model instanceof ClientSideRowModel ? model.getSourceRowCount() : rowCount,
        });
        const commit = this.hooks.preparePresentation
            ? this.runValueProcessing(() => this.hooks.preparePresentation!(candidate))
            : undefined;
        return Object.freeze({ ...candidate, commit });
    }

    private replaceRowModel(rowModel: OwnedRowModel<T>): void {
        this.rowModel = rowModel;
        this.rowModelRevision++;
        this.hooks.onRowModelChanged?.(rowModel);
    }

    private prepareIdentity(
        rows: OwnedRowModel<T>,
        existing: RowIdentityModel<T> | null = null,
        dataRevision?: number,
    ): RowIdentityModel<T> {
        try {
            return this.runValueProcessing(() => {
                const identity =
                    existing ??
                    new RowIdentityModel(rows, this.identityConfig, {
                        required: this.identityRequired,
                        createUUID: this.createUUID,
                        dataRevision,
                    });
                if (this.identityRequired) identity.prepareClient();
                return identity;
            });
        } catch (error) {
            if (error instanceof RowIdentityError) this.emitValueError(error);
            throw error;
        }
    }

    private commitIdentity(identity: RowIdentityModel<T>): void {
        if (identity !== this.identityModel) this.identityModel?.destroy();
        this.identityModel = identity;
        // Setter performs no user work; all client IDs were prepared before commit.
        this.rowModel.setIdentityGetter(
            identity.hasExplicitIdentity()
                ? (row, index): string => {
                      try {
                          return this.runValueProcessing(() => identity.getRowId(index, row))!;
                      } catch (error) {
                          if (error instanceof RowIdentityError) this.emitValueError(error);
                          throw error;
                      }
                  }
                : undefined,
        );
    }

    private assertCanMutate(): void {
        if (this.destroyed) throw new Error('Cannot use a destroyed grid');
        this.hooks.assertActive?.();
        if (this.menuProviderActive) throw new Error('Cannot mutate grid during menu provider');
        if (this.valueProcessing) {
            throw new Error('Cannot mutate grid during value processing');
        }
        if (this.eventDispatchDepth > 0) {
            throw new Error('Cannot mutate grid during event dispatch');
        }
    }

    private createClientView(
        rowModel: ClientSideRowModel<T>,
        state: Readonly<LegacyGridState>,
        source: GridEventSource,
    ): Readonly<ClientDataResult> {
        try {
            return this.runValueProcessing(() =>
                createClientDataView(rowModel, this.columnModel, this.valueService, state),
            );
        } catch (error) {
            if (error instanceof GridValueError) this.emitValueError(error, source);
            throw error;
        }
    }

    private normalizePaginationChange(
        requestedChange: GridStateChange,
        pagination: Readonly<GridState['pagination']>,
    ): GridStateChange | null {
        if (paginationStatesEqual(requestedChange.state.pagination, pagination)) {
            return requestedChange;
        }
        return this.stateModel.preparePatch({
            ...requestedChange.state,
            pagination,
        });
    }

    private emitMutation(
        source: GridEventSource,
        change?: GridStateChange | null,
        columns?: PreparedColumnTransaction<T> | null,
        previousState?: Readonly<GridState>,
        rowMutation = true,
        presentation?: Readonly<PreparedPresentation<T>>,
    ): void {
        const transactionVersion = ++this.transactionVersion;
        const modelVersion = rowMutation ? ++this.modelVersion : this.modelVersion;
        const state = this.getState();
        const layoutVersion = this.columnModel.getLayoutSnapshot().layoutVersion;
        const base = { source, state, transactionVersion, modelVersion, layoutVersion } as const;
        const events: GridEventMap[GridEventType][] = [];

        if (columns)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'columnStateChanged',
                    columns: state.columns,
                    previousColumns: previousState?.columns ?? state.columns,
                }),
            );

        if (change?.sortChanged) {
            events.push(Object.freeze({ ...base, type: 'sortChanged', sort: state.sort }));
        }
        if (change?.filterChanged) {
            events.push(
                Object.freeze({
                    ...base,
                    type: 'filterChanged',
                    filters: state.filters,
                    quickFilter: state.quickFilter,
                }),
            );
        }
        if (change?.paginationChanged) {
            events.push(
                Object.freeze({
                    ...base,
                    type: 'paginationChanged',
                    pagination: state.pagination,
                }),
            );
        }
        if (change || columns) {
            events.push(
                Object.freeze({
                    ...base,
                    type: 'stateChanged',
                    previousState:
                        previousState ??
                        Object.freeze({
                            ...change!.previousState,
                            version: 2,
                            columns: state.columns,
                        }),
                }),
            );
        }
        if (rowMutation)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'modelUpdated',
                    rowCount: presentation?.rowCount ?? this.rowModel.getDisplayedRowCount(),
                    totalRowCount: presentation?.totalRowCount ?? this.rowModel.getTotalRowCount(),
                }),
            );
        this.emitEvents(events);
    }

    private emitEvents(events: readonly GridEventMap[GridEventType][]): void {
        this.eventDispatchDepth++;
        try {
            this.eventService.emitBatch(events);
        } finally {
            this.eventDispatchDepth--;
        }
    }
}

function normalizeFocusOptions(value: Readonly<FocusOptions>): Required<FocusOptions> {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        throw new Error('Focus options must be an object');
    for (const key of Object.keys(value)) {
        if (key !== 'focusDom' && key !== 'ensureVisible')
            throw new Error(`Unknown focus option "${key}"`);
        const option = value[key];
        if (option !== undefined && typeof option !== 'boolean')
            throw new Error(`Focus option "${key}" must be boolean`);
    }
    return { focusDom: value.focusDom ?? true, ensureVisible: value.ensureVisible ?? true };
}

function paginationStatesEqual(
    left: Readonly<GridState['pagination']>,
    right: Readonly<GridState['pagination']>,
): boolean {
    return (
        left.enabled === right.enabled &&
        left.page === right.page &&
        left.pageSize === right.pageSize
    );
}
