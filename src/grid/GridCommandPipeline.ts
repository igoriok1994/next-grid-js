import { createClientDataView, type ClientDataResult } from '../data/client/ClientDataPipeline.ts';
import {
    prepareClientRowTransaction,
    prepareClientRowTransactions,
    type ClientRowTransactionCandidate,
} from '../data/client/ClientRowTransactions.ts';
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
import { ClientSideRowModel, DirectRowModel, type ClientDisplayView } from '../model/RowModel.ts';
import type { OwnedRowModel } from '../model/RowModel.ts';
import { isAsyncRowModel } from '../model/AsyncRowModel.ts';
import type {
    DatasourceState,
    RemoteDatasource,
    ViewportDatasource,
} from '../data/remote/RemoteTypes';
import type { PreparedRemoteState } from '../model/RemoteRowModel';
import {
    assertRemoteDatasource,
    assertViewportDatasource,
} from '../data/remote/RemoteValidation.ts';
import { GridValueError, ValueService } from '../model/ValueService.ts';
import { prepareCellChanges, snapshotCellMutationOptions } from '../model/CellMutationService.ts';
import { EditModel, inspectEditableValue } from '../model/EditModel.ts';
import { RowIdentityModel, RowIdentityError } from '../model/RowIdentityModel.ts';
import type { NormalizedRowIdentity } from '../model/RowIdentityModel.ts';
import { assertAlignment } from '../rendering/ViewportNavigation.ts';
import { FocusModel, type FocusChange } from '../model/FocusModel.ts';
import { getReachableLeafIds } from '../model/GridNavigation.ts';
import {
    SelectionModel,
    normalizeSelectionIdentity,
    type SelectionChange,
    type SelectedRowEntry,
} from '../model/SelectionModel.ts';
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
    CellKey,
    CellRangeState,
    CellSelectionOptions,
    ScrollAlignment,
    FocusPosition,
    FocusOptions,
    RowSelectionOptions,
    SelectionState,
    RowIndexInterval,
    RowDataTransaction,
    RowTransactionResult,
    CellValueChange,
    CellMutationOptions,
    CellMutationResult,
    CellValueChangeRecord,
    ValueChangeOrigin,
    EditSession,
    EditSessionChangedEvent,
    EditSessionChangeReason,
} from '../types.ts';
import { GridEventService } from './GridEventService.ts';
import { GridStateModel, splitGridStateInput, type GridStateChange } from './GridStateModel.ts';
import {
    normalizeHistoryOptions,
    UndoRedoModel,
    type HistoryDirection,
    type HistoryReplay,
} from '../model/UndoRedoModel.ts';
import { prepareRowHistory, type RowHistoryEntry } from '../data/client/RowHistory.ts';
import type { HistoryOptions, HistoryState, HistoryResult, HistoryChangedEvent } from '../types.ts';
import type { FillOptions, FillRange } from '../types.ts';
import {
    normalizeFillOptions,
    prepareFillPlan,
    type FillSelection,
} from '../data/client/CellFill.ts';
import { prepareClipboardTargets } from '../data/clipboard/ClipboardTargets.ts';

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

export interface PreparedGridEditor {
    readonly accept: (session: Readonly<EditSession>) => void;
    readonly dispose: () => void;
}

export interface GridCommandPipelineHooks<T extends object> {
    readonly assertActive?: () => void;
    readonly onRowModelChanged?: (rowModel: OwnedRowModel<T>) => void;
    readonly onDataEpochChanged?: () => void;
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
    readonly prepareRowTransaction?: (
        previous: ClientSideRowModel<T>,
        next: ClientSideRowModel<T>,
    ) => () => void;
    readonly prepareEditor?: (
        candidate: Readonly<Omit<EditSession, 'token' | 'validationMessage'>>,
        data: T,
        column: Readonly<ReturnType<ColumnModel<T>['getColumns']>[number]>,
    ) => PreparedGridEditor | false | undefined;
}

export interface VisibilityRequest {
    readonly displayIndex?: number;
    readonly colId?: string;
    readonly alignment: ScrollAlignment;
    readonly header?: boolean;
}

export interface GridCommandPipelineOptions<T extends object> {
    readonly fill?: false | Readonly<FillOptions>;
    readonly history?: false | Readonly<HistoryOptions>;
    readonly rowModel: OwnedRowModel<T>;
    readonly rowIdGetter?: (row: T, sourceIndex: number) => string;
    readonly rowIdentity?: Readonly<NormalizedRowIdentity<T>> | null;
    readonly identityRequired?: boolean;
    readonly rowSelection?: false | Readonly<RowSelectionOptions>;
    readonly cellSelection?: false | Readonly<CellSelectionOptions>;
    readonly identityModel?: RowIdentityModel<T>;
    readonly createUUID?: () => string;
    readonly stateModel: GridStateModel;
    readonly columnModel: ColumnModel<T>;
    readonly valueService: ValueService<T>;
    readonly eventService: GridEventService;
    readonly hooks: GridCommandPipelineHooks<T>;
    readonly initialColumns?: Readonly<ColumnState>;
    readonly initialSelection?: Readonly<SelectionState>;
}

export interface GridCommandVersions {
    readonly selectionVersion: number;
    readonly focusVersion: number;
    readonly transactionVersion: number;
    readonly modelVersion: number;
    readonly processingVersion: number;
    readonly layoutVersion: number;
}

export interface RowSelectionSummary {
    readonly loadedOnly?: boolean;
    readonly disabled: boolean;
    readonly checked: boolean;
    readonly mixed: boolean;
}

export interface PreparedDatasourceFrame<T extends object> {
    readonly state: Readonly<LegacyGridState>;
    readonly prepare: (layout: Readonly<ColumnLayoutSnapshot<T>>) => {
        readonly commit: () => void;
        readonly emit: () => void;
    };
}

const DISABLED_ROW_SELECTION: Readonly<RowSelectionSummary> = Object.freeze({
    disabled: true,
    checked: false,
    mixed: false,
});

export class GridCommandPipeline<T extends object> {
    private readonly fillOptions: false | Readonly<Required<FillOptions>>;
    private fillSelectionCache: {
        readonly stamp: string;
        value: Readonly<FillSelection> | null;
    } | null = null;
    private readonly historyOptions: false | Readonly<Required<HistoryOptions>>;
    private historyModel: UndoRedoModel<RowHistoryEntry<T>> | null = null;
    private readonly focusModel = new FocusModel();
    private readonly rowSelection: false | Readonly<RowSelectionOptions>;
    private readonly cellSelection: false | Readonly<CellSelectionOptions>;
    private rangeSerial = 0;
    private cellAnchor: {
        readonly key: Readonly<CellKey>;
        readonly sourceIndex: number;
        readonly dataEpoch: string;
        readonly rangeId: string | null;
    } | null = null;
    private selectionModel: SelectionModel | null = null;
    private emptySelection: Readonly<SelectionState> | null = null;
    private savedEmptySelection: Readonly<SelectionState> | null = null;
    private initialSelection?: Readonly<SelectionState>;
    private rowAnchor: Readonly<SelectedRowEntry & { dataEpoch: string }> | null = null;
    private rowSummary: { stamp: string; value: Readonly<RowSelectionSummary> } | null = null;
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
    private editRequestSerial = 0;
    private editModel: EditModel | null = null;
    private committingEditToken: number | null = null;
    private reportedDatasourceErrors = new Set<string>();

    constructor(options: GridCommandPipelineOptions<T>) {
        this.fillOptions = normalizeFillOptions(options.fill);
        this.historyOptions = normalizeHistoryOptions(options.history);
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
        this.rowSelection = options.rowSelection ?? false;
        this.cellSelection = options.cellSelection ?? false;
        this.identityRequired =
            options.identityRequired === true ||
            this.rowSelection !== false ||
            this.cellSelection !== false;
        this.createUUID = options.createUUID;
        this.identityModel = options.identityModel ?? null;
        this.stateModel = options.stateModel;
        this.columnModel = options.columnModel;
        this.valueService = options.valueService;
        this.eventService = options.eventService;
        this.hooks = options.hooks;
        this.initialColumns = options.initialColumns;
        this.initialSelection = options.initialSelection;
    }

    initialize(): Readonly<GridState> {
        const identity = this.prepareIdentity(this.rowModel, this.identityModel);
        let state = this.stateModel.getSnapshot();
        if (isAsyncRowModel(this.rowModel)) {
            const candidate = this.rowModel.prepareState(state);
            const change = paginationStatesEqual(state.pagination, candidate.pagination)
                ? null
                : this.stateModel.preparePatch({ version: 1, pagination: candidate.pagination });
            const columns = this.prepareColumns(this.initialColumns, candidate.rowCount);
            const presentation = this.preparePresentation(
                change?.state ?? state,
                columns,
                candidate.rowCount,
                candidate.totalRowCount,
            );
            const initial = this.prepareInitialSelection(
                identity,
                columns?.layout ?? this.columnModel.getLayoutSnapshot(),
            );
            candidate.commit();
            if (change) this.stateModel.commitPrepared(change);
            if (columns) this.columnModel.commitPrepared(columns);
            presentation.commit?.();
            this.selectionModel = initial.model;
            this.commitIdentity(identity);
            if (initial.change) this.selectionModel!.commitPrepared(initial.change);
            this.initialSelection = undefined;
            return this.getState();
        }
        if (!(this.rowModel instanceof ClientSideRowModel)) {
            const count = this.captureDisplayedRowCount();
            const columns = this.prepareColumns(this.initialColumns, count);
            const presentation = this.preparePresentation(state, columns, count);
            const initial = this.prepareInitialSelection(
                identity,
                columns?.layout ?? this.columnModel.getLayoutSnapshot(),
            );
            if (columns) this.columnModel.commitPrepared(columns);
            presentation.commit?.();
            this.selectionModel = initial.model;
            this.commitIdentity(identity);
            if (initial.change) this.selectionModel!.commitPrepared(initial.change);
            this.retainSelectedIdentities();
            this.initialSelection = undefined;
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
        const initial = this.prepareInitialSelection(
            identity,
            columns?.layout ?? this.columnModel.getLayoutSnapshot(),
        );
        if (change) this.stateModel.commitPrepared(change);
        this.rowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
        if (columns) this.columnModel.commitPrepared(columns);
        presentation.commit?.();
        this.selectionModel = initial.model;
        this.commitIdentity(identity);
        if (initial.change) this.selectionModel!.commitPrepared(initial.change);
        this.retainSelectedIdentities();
        this.initialSelection = undefined;
        return this.getState();
    }

    getIdentityModel(): RowIdentityModel<T> {
        if (!this.identityModel) throw new Error('Grid row identity is not initialized');
        return this.identityModel;
    }

    getSelectionState(): Readonly<SelectionState> {
        if (this.selectionModel) return this.selectionModel.getSnapshot();
        return (this.emptySelection ??= Object.freeze({
            version: 1,
            rowIdentity: this.getIdentityModel().getSelectionIdentity(),
            rowIds: Object.freeze([]),
            ranges: Object.freeze([]),
        }));
    }

    private getSavedSelection(): Readonly<SelectionState> {
        if (!this.identityModel)
            return Object.freeze({
                version: 1,
                rowIdentity: Object.freeze({ kind: 'stable' }),
                rowIds: Object.freeze([]),
                ranges: Object.freeze([]),
            });
        const selection = this.getSelectionState();
        if (selection.rowIdentity.kind === 'stable') return selection;
        return (this.savedEmptySelection ??= Object.freeze({
            ...selection,
            rowIds: Object.freeze([]),
            ranges: Object.freeze([]),
        }));
    }

    private prepareInitialSelection(
        identity: RowIdentityModel<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
    ): {
        model: SelectionModel | null;
        change: Readonly<SelectionChange> | null;
    } {
        const model =
            this.rowSelection === false && this.cellSelection === false
                ? null
                : new SelectionModel(
                      this.rowSelection === false ? false : this.rowSelection.mode,
                      identity.getSelectionIdentity(),
                      this.cellSelection,
                  );
        const change =
            this.initialSelection === undefined
                ? null
                : this.prepareRestoredSelection(
                      this.initialSelection,
                      this.rowModel,
                      identity,
                      layout,
                      'stateRestore',
                      true,
                      model,
                  );
        return { model, change };
    }

    applySelectionState(state: Readonly<SelectionState>, source: GridEventSource = 'api'): void {
        this.assertCanMutate();
        const change = this.prepareRestoredSelection(
            state,
            this.rowModel,
            this.getIdentityModel(),
            this.columnModel.getLayoutSnapshot(),
            source,
            false,
        );
        this.commitSelection(change, source);
    }

    private prepareRestoredSelection(
        state: Readonly<SelectionState>,
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        source: GridEventSource,
        saved: boolean,
        model: SelectionModel | null = this.selectionModel,
    ): Readonly<SelectionChange> | null {
        return this.withIdentityErrors(source, () => {
            if (
                !state ||
                typeof state !== 'object' ||
                Array.isArray(state) ||
                state.version !== 1 ||
                Object.keys(state).some(
                    (key) => !['version', 'rowIdentity', 'rowIds', 'ranges'].includes(key),
                ) ||
                !Array.isArray(state.rowIds) ||
                !Array.isArray(state.ranges)
            )
                throw new Error('Invalid selection snapshot');
            const nonempty = state.rowIds.length > 0 || state.ranges.length > 0;
            const inputIdentity = normalizeSelectionIdentity(state.rowIdentity);
            const descriptor = identity.getSelectionIdentity();
            if (this.rowSelection === false && state.rowIds.length)
                throw new Error('Row selection is disabled');
            if (this.cellSelection === false && state.ranges.length)
                throw new Error('Cell selection is disabled');
            if (
                this.rowSelection !== false &&
                this.rowSelection.mode === 'single' &&
                state.rowIds.length > 1
            )
                throw new Error('Single row selection accepts at most one row');
            if (
                this.cellSelection !== false &&
                state.ranges.length >
                    (this.cellSelection.mode === 'single'
                        ? 1
                        : (this.cellSelection.maxRanges ?? 64))
            )
                throw new Error('Cell selection range limit exceeded');
            if (nonempty) {
                if (saved && descriptor.kind === 'generated')
                    throw new Error('Generated selection cannot be restored from saved GridState');
                if (descriptor.kind !== inputIdentity.kind)
                    throw new Error('Selection identity strategy does not match the grid');
                if (
                    descriptor.kind === 'generated' &&
                    (inputIdentity.kind !== 'generated' ||
                        inputIdentity.dataEpoch !== descriptor.dataEpoch ||
                        inputIdentity.strategy !== descriptor.strategy)
                )
                    throw new Error(
                        'Selection epoch or generated strategy does not match the grid',
                    );
            }
            const resolve = (id: string): SelectedRowEntry => {
                if (
                    descriptor.kind === 'stable' &&
                    rows instanceof DirectRowModel &&
                    !rows.hasRowIdLookup()
                )
                    throw new Error(
                        'Direct ID selection restore requires authoritative row lookup',
                    );
                const sourceIndex = identity.getSourceIndexById(id);
                if (sourceIndex === undefined) throw new Error(`Unknown selected row "${id}"`);
                return { rowId: id, sourceIndex };
            };
            const entries = state.rowIds.map(resolve);
            const count = rows.getSourceRowCount();
            const ranges = state.ranges.map((range) => {
                if (
                    !range ||
                    typeof range !== 'object' ||
                    !Array.isArray(range.colIds) ||
                    !range.rows
                )
                    throw new Error('Invalid restored cell range');
                for (const id of range.colIds)
                    if (!this.columnModel.hasColumn(id))
                        throw new Error(`Unknown range data column "${id}"`);
                if (range.rows.kind === 'ids') {
                    if (!Array.isArray(range.rows.rowIds))
                        throw new Error('Invalid range row identities');
                    const cohort: SelectedRowEntry[] = range.rows.rowIds.map(resolve);
                    cohort.sort((a, b) => a.sourceIndex - b.sourceIndex);
                    return {
                        ...range,
                        rows: { kind: 'ids' as const, rowIds: cohort.map((row) => row.rowId) },
                    };
                }
                if (range.rows.kind !== 'sourceIntervals' || !(rows instanceof DirectRowModel))
                    throw new Error('Source interval restore requires a direct source');
                if (range.rows.dataEpoch !== identity.getDataEpoch())
                    throw new Error('Cell interval epoch does not match the grid');
                if (
                    !Array.isArray(range.rows.intervals) ||
                    range.rows.intervals.some(
                        (interval: Readonly<RowIndexInterval>) =>
                            !interval || interval.last >= count,
                    )
                )
                    throw new Error('Cell interval exceeds the source bounds');
                return range;
            });
            // Hidden leaves remain valid cohort members; the final layout controls only paint.
            void layout;
            const target = model ?? new SelectionModel(false, descriptor, false);
            const change = target.prepareSelection(
                entries,
                ranges,
                nonempty ? inputIdentity : descriptor,
            );
            return model ? change : null;
        });
    }

    private prepareFocusReconcile(
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        count: number,
        source: GridEventSource,
        view?: Readonly<ClientDisplayView>,
        page?: Readonly<{ windowStart: number; windowLength: number }>,
    ): Readonly<FocusChange> | null {
        const current = this.getFocusPosition();
        if (!current) return null;
        const replacement = identity !== this.identityModel;
        if (
            replacement &&
            (!this.canRetainIdentity(identity) ||
                (rows instanceof DirectRowModel && !rows.hasRowIdLookup()))
        )
            return this.focusModel.prepareFocus(null);
        const projection =
            current.kind === 'cell' &&
            rows === this.rowModel &&
            !replacement &&
            !view &&
            !page &&
            current.displayIndex < count &&
            this.isFocusProjectionCurrent()
                ? { displayIndex: current.displayIndex, rowId: current.rowId }
                : current.kind === 'cell' && count > 0
                  ? this.withIdentityErrors(source, () => {
                        const index =
                            current.rowId !== null && identity.hasExplicitIdentity()
                                ? identity.getSourceIndexById(current.rowId)
                                : this.rowModel.getSourceIndex(current.displayIndex);
                        let displayIndex: number | undefined;
                        if (index !== undefined) {
                            if (view) {
                                const rank = view.mapping?.indexOf(index) ?? index;
                                if (
                                    rank >= view.windowStart &&
                                    rank < view.windowStart + view.windowLength
                                )
                                    displayIndex = rank - view.windowStart;
                            } else if (page && rows instanceof ClientSideRowModel)
                                displayIndex = rows.getDisplayIndexInWindow(
                                    index,
                                    page.windowStart,
                                    page.windowLength,
                                );
                            else displayIndex = rows.getDisplayIndex(index);
                        }
                        displayIndex ??= Math.min(current.displayIndex, count - 1);
                        const rank = (view?.windowStart ?? page?.windowStart ?? 0) + displayIndex;
                        const sourceIndex = view
                            ? (view.mapping?.[rank] ?? rank)
                            : page && rows instanceof ClientSideRowModel
                              ? rows.getProcessedSourceIndex(rank)!
                              : rows.getSourceIndex(displayIndex)!;
                        const data = rows.getSourceRow(sourceIndex);
                        const rowId =
                            data === undefined
                                ? null
                                : identity.hasExplicitIdentity()
                                  ? (identity.getRowId(sourceIndex, data) ?? null)
                                  : String(sourceIndex);
                        return { displayIndex, rowId };
                    })
                  : null;
        return this.focusModel.prepareReconcile({
            rowCount: count,
            colIds: this.getReconciliationColumns(layout),
            previousColIds: this.getReconciliationColumns(this.columnModel.getLayoutSnapshot()),
            row: projection,
        });
    }

    private getReconciliationColumns(layout: Readonly<ColumnLayoutSnapshot<T>>): readonly string[] {
        // A provisional host clip cannot invalidate an already accepted logical column.
        return layout.context.isMeasurable
            ? getReachableLeafIds(layout)
            : [...layout.start.columns, ...layout.center.columns, ...layout.end.columns].map(
                  (column) => column.colId,
              );
    }

    private commitReconciledFocus(change: Readonly<FocusChange> | null): void {
        if (change) {
            this.focusModel.commitPrepared(change);
            this.cellAnchor = null;
        }
        this.stampFocusProjection(this.getFocusPosition());
    }

    getSelectionModel(): SelectionModel | null {
        return this.selectionModel;
    }

    getRowSelectionSummary(): Readonly<RowSelectionSummary> {
        if (
            !this.selectionModel ||
            this.rowSelection === false ||
            this.rowSelection.mode !== 'multiple' ||
            (!(this.rowModel instanceof ClientSideRowModel) && !isAsyncRowModel(this.rowModel))
        )
            return DISABLED_ROW_SELECTION;
        const stamp = `${this.modelVersion}:${this.processingVersion}:${this.selectionModel.getVersion()}`;
        if (this.rowSummary?.stamp === stamp) return this.rowSummary.value;
        if (isAsyncRowModel(this.rowModel)) {
            const loaded = Array.from(this.rowModel.getLoadedSourceIndices());
            const selected = loaded.filter((index) => {
                const id = this.getIdentityModel().getRowId(index);
                return id !== undefined && this.selectionModel!.isRowSelected(id);
            }).length;
            const value = Object.freeze({
                loadedOnly: true,
                disabled: loaded.length === 0,
                checked: loaded.length > 0 && selected === loaded.length,
                mixed: selected > 0 && selected < loaded.length,
            });
            this.rowSummary = { stamp, value };
            return value;
        }
        const count = this.rowModel.getTotalRowCount();
        let selected = 0;
        for (const entry of this.selectionModel.getRowEntries())
            if (this.rowModel.getDisplayIndexInWindow(entry.sourceIndex, 0, count) !== undefined)
                selected++;
        const value = Object.freeze({
            disabled: count === 0,
            checked: count > 0 && selected === count,
            mixed: selected > 0 && selected < count,
        });
        this.rowSummary = { stamp, value };
        return value;
    }

    toggleFilteredRowSelection(): void {
        this.assertCanMutate();
        const model = this.assertRowSelection();
        if (
            isAsyncRowModel(this.rowModel) &&
            this.rowSelection !== false &&
            this.rowSelection.mode === 'multiple'
        ) {
            if (this.getRowSelectionSummary().checked)
                this.commitSelection(model.prepareRows([]), 'ui');
            else this.selectAllRows('filtered', 'ui');
            return;
        }
        if (
            !(this.rowModel instanceof ClientSideRowModel) ||
            this.rowSelection === false ||
            this.rowSelection.mode !== 'multiple'
        )
            throw new Error('Header row select-all is unsupported');
        const rowModel = this.rowModel;
        const summary = this.getRowSelectionSummary();
        if (summary.disabled) return;
        const count = rowModel.getTotalRowCount();
        const retained = model
            .getRowEntries()
            .filter(
                (entry) =>
                    rowModel.getDisplayIndexInWindow(entry.sourceIndex, 0, count) === undefined,
            );
        const entries = summary.checked
            ? retained
            : this.withIdentityErrors('ui', () => {
                  const result: SelectedRowEntry[] = [...retained];
                  for (let rank = 0; rank < count; rank++) {
                      const sourceIndex = rowModel.getProcessedSourceIndex(rank)!;
                      const rowId = this.getIdentityModel().getRowId(sourceIndex);
                      if (rowId !== undefined) result.push({ rowId, sourceIndex });
                  }
                  return result;
              });
        this.commitSelection(model.prepareRows(entries), 'ui');
    }

    selectRowFromUi(
        displayIndex: number,
        colId: string,
        action: 'replace' | 'toggle' | 'extend',
        focusDom = true,
    ): boolean {
        this.assertCanMutate();
        const model = this.assertRowSelection();
        this.assertVisibleColumn(colId);
        if (action !== 'replace' && action !== 'toggle' && action !== 'extend')
            throw new Error('Invalid row selection gesture');
        const row = this.resolveSelectionRow({ displayIndex }, 'ui');
        if (!row) return false;
        const focus = Object.freeze({
            kind: 'cell' as const,
            displayIndex,
            rowId: row.rowId,
            colId,
        });
        if (!this.hooks.canFocus?.(focus)) return false;
        const identity = this.getIdentityModel();
        const anchor =
            this.rowAnchor?.dataEpoch === identity.getDataEpoch() ? this.rowAnchor : null;
        const anchorIndex = anchor
            ? this.withIdentityErrors('ui', () => this.rowModel.getDisplayIndex(anchor.sourceIndex))
            : undefined;
        let selection: Readonly<SelectionChange> | null;
        if (
            action === 'extend' &&
            this.rowSelection !== false &&
            this.rowSelection.mode === 'multiple' &&
            anchorIndex !== undefined
        ) {
            const entries = this.withIdentityErrors('ui', () => {
                const result: SelectedRowEntry[] = [];
                const first = Math.min(anchorIndex, displayIndex);
                const last = Math.max(anchorIndex, displayIndex);
                const include = (index: number): void => {
                    const sourceIndex = this.rowModel.getSourceIndex(index)!;
                    const data = this.rowModel.getSourceRow(sourceIndex);
                    const rowId =
                        data === undefined ? undefined : identity.getRowId(sourceIndex, data);
                    if (rowId !== undefined) result.push({ rowId, sourceIndex });
                };
                if (isAsyncRowModel(this.rowModel)) {
                    for (const sourceIndex of this.rowModel.getLoadedSourceIndices()) {
                        const index = this.rowModel.getDisplayIndex(sourceIndex);
                        if (index !== undefined && index >= first && index <= last) include(index);
                    }
                } else for (let index = first; index <= last; index++) include(index);
                return result;
            });
            selection = model.prepareRows(entries);
        } else {
            selection = model.prepareRow(
                row,
                action === 'toggle' ? !model.isRowSelected(row.rowId) : true,
                action !== 'toggle',
            );
        }
        const focusChange = this.focusModel.prepareFocus(focus);
        const previousState = this.getState();
        if (selection) model.commitPrepared(selection);
        if (focusChange) this.focusModel.commitPrepared(focusChange);
        if (selection) this.retainSelectedIdentities();
        if (action !== 'extend' || anchorIndex === undefined)
            this.rowAnchor = Object.freeze({ ...row, dataEpoch: identity.getDataEpoch() });
        this.stampFocusProjection(focus);
        const committedVersion = selection || focusChange ? ++this.transactionVersion : undefined;
        if (focusDom && this.hooks.focusDom) {
            this.eventDispatchDepth++;
            try {
                this.hooks.focusDom();
            } finally {
                this.eventDispatchDepth--;
            }
        }
        if (selection || focusChange) {
            this.hooks.scheduleRender();
            this.emitMutation(
                'ui',
                null,
                null,
                previousState,
                false,
                undefined,
                selection,
                focusChange,
                committedVersion,
            );
        }
        return true;
    }

    setRowSelected(
        address: Readonly<RowAddress>,
        selected: boolean,
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        if (typeof selected !== 'boolean') throw new Error('Row selected flag must be boolean');
        const model = this.assertRowSelection();
        const row = this.resolveSelectionRow(address, source);
        if (!row) return false;
        this.commitSelection(model.prepareRow(row, selected), source);
        return true;
    }

    toggleRowSelected(address: Readonly<RowAddress>, source: GridEventSource = 'ui'): boolean {
        this.assertCanMutate();
        const model = this.assertRowSelection();
        const row = this.resolveSelectionRow(address, source);
        if (!row) return false;
        this.commitSelection(model.prepareRow(row, !model.isRowSelected(row.rowId)), source);
        return true;
    }

    isRowSelected(address: Readonly<RowAddress>): boolean {
        if (this.destroyed) throw new Error('Cannot use a destroyed grid');
        this.hooks.assertActive?.();
        assertRowAddress(address);
        if (!this.selectionModel) return false;
        const row = this.resolveSelectionRow(address, 'api');
        return row !== undefined && this.selectionModel.isRowSelected(row.rowId);
    }

    selectAllRows(
        scope: 'filtered' | 'page' | 'all' = 'filtered',
        source: GridEventSource = 'api',
    ): void {
        this.assertCanMutate();
        const selection = this.assertRowSelection();
        if (scope !== 'filtered' && scope !== 'page' && scope !== 'all')
            throw new Error('Invalid row select-all scope');
        if (isAsyncRowModel(this.rowModel)) {
            const rows = this.rowModel;
            const entries = this.withIdentityErrors(source, () =>
                Array.from(rows.getLoadedSourceIndices()).flatMap((sourceIndex) => {
                    if (scope === 'page' && rows.getDisplayIndex(sourceIndex) === undefined)
                        return [];
                    const rowId = this.getIdentityModel().getRowId(sourceIndex);
                    return rowId === undefined ? [] : [{ rowId, sourceIndex }];
                }),
            );
            this.commitSelection(selection.prepareRows(entries), source);
            return;
        }
        if (!(this.rowModel instanceof ClientSideRowModel))
            throw new Error('Direct source row select-all is unsupported');
        const rowModel = this.rowModel;
        const count =
            scope === 'all'
                ? rowModel.getSourceRowCount()
                : scope === 'page'
                  ? rowModel.getDisplayedRowCount()
                  : rowModel.getTotalRowCount();
        const entries = this.withIdentityErrors(source, () => {
            const result: SelectedRowEntry[] = [];
            for (let index = 0; index < count; index++) {
                const sourceIndex =
                    scope === 'all'
                        ? index
                        : scope === 'page'
                          ? rowModel.getSourceIndex(index)!
                          : rowModel.getProcessedSourceIndex(index)!;
                const rowId = this.getIdentityModel().getRowId(sourceIndex);
                if (rowId !== undefined) result.push({ rowId, sourceIndex });
            }
            return result;
        });
        this.commitSelection(selection.prepareRows(entries), source);
    }

    clearRowSelection(source: GridEventSource = 'api'): void {
        this.assertCanMutate();
        this.rowAnchor = null;
        if (!this.selectionModel) return;
        this.commitSelection(this.selectionModel.prepareRows([]), source);
    }

    canStartCellRange(
        hit: Readonly<{ displayIndex: number; colId: string }>,
        add: boolean,
    ): boolean {
        this.assertCanMutate();
        if (
            this.cellSelection === false ||
            this.cellSelection.mode !== 'range' ||
            !this.columnModel.hasColumn(hit.colId)
        )
            return false;
        if (add && !this.canAddCellRange()) return false;
        const end = this.resolveRangeEndpoint(
            { row: { displayIndex: hit.displayIndex }, colId: hit.colId },
            'ui',
        );
        return (
            end !== undefined &&
            (this.hooks.canFocus?.({
                kind: 'cell',
                displayIndex: end.displayIndex,
                colId: hit.colId,
                rowId: end.key.kind === 'id' ? end.key.rowId : null,
            }) ??
                false)
        );
    }

    canAddCellRange(): boolean {
        return (
            this.cellSelection !== false &&
            this.cellSelection.mode === 'range' &&
            (this.selectionModel?.getSnapshot().ranges.length ?? 0) <
                (this.cellSelection.maxRanges ?? 64)
        );
    }

    getCellGestureAnchor(
        fallback: Readonly<{ displayIndex: number; colId: string }>,
    ): Readonly<{ displayIndex: number; colId: string; rangeId?: string | null }> {
        const anchor = this.cellAnchor;
        const current = this.getFocusPosition();
        const index =
            anchor && anchor.dataEpoch === this.getIdentityModel().getDataEpoch()
                ? this.withIdentityErrors('ui', () =>
                      this.rowModel.getDisplayIndex(anchor.sourceIndex),
                  )
                : !anchor && current?.kind === 'cell' && this.isFocusProjectionCurrent()
                  ? current.displayIndex
                  : undefined;
        const colId = anchor?.key.colId ?? (current?.kind === 'cell' ? current.colId : undefined);
        if (
            index === undefined ||
            !colId ||
            !this.columnModel.hasColumn(colId) ||
            !this.hooks.canFocus?.({ kind: 'cell', displayIndex: index, colId, rowId: null })
        )
            return fallback;
        return { displayIndex: index, colId, rangeId: anchor?.rangeId ?? null };
    }

    selectCellFromUi(
        displayIndex: number,
        colId: string,
        action: 'replace' | 'add' | 'extend',
        selectRow = false,
        ensureVisible = false,
        gestureStart?: Readonly<CellAddress>,
    ): boolean {
        this.assertCanMutate();
        const model = this.assertCellSelection();
        if (action !== 'replace' && action !== 'add' && action !== 'extend')
            throw new Error('Invalid cell selection gesture');
        const end = this.resolveRangeEndpoint({ row: { displayIndex }, colId }, 'ui');
        if (!end) return false;
        const identity = this.getIdentityModel();
        const sourceIndex =
            end.key.kind === 'sourceIndex'
                ? end.key.sourceIndex
                : this.withIdentityErrors('ui', () => this.rowModel.getSourceIndex(displayIndex)!);
        const rowId =
            end.key.kind === 'id'
                ? end.key.rowId
                : this.withIdentityErrors('ui', () => identity.getRowId(sourceIndex)!);
        const focus = Object.freeze({ kind: 'cell' as const, displayIndex, rowId, colId });
        if (!this.hooks.canFocus?.(focus)) return false;
        const columns = this.getSelectableColumns();
        const extending =
            action === 'extend' &&
            this.cellSelection !== false &&
            this.cellSelection.mode === 'range';
        const adding =
            action === 'add' && this.cellSelection !== false && this.cellSelection.mode === 'range';
        let anchor = extending ? this.cellAnchor : null;
        let startIndex =
            anchor &&
            anchor.dataEpoch === identity.getDataEpoch() &&
            columns.includes(anchor.key.colId)
                ? this.withIdentityErrors('ui', () =>
                      this.rowModel.getDisplayIndex(anchor!.sourceIndex),
                  )
                : undefined;
        if (gestureStart && !extending) {
            const start = this.resolveRangeEndpoint(gestureStart, 'ui');
            if (!start) return false;
            startIndex = start.displayIndex;
            anchor = {
                key: start.key,
                sourceIndex:
                    start.key.kind === 'sourceIndex'
                        ? start.key.sourceIndex
                        : this.withIdentityErrors(
                              'ui',
                              () => this.rowModel.getSourceIndex(start.displayIndex)!,
                          ),
                dataEpoch: identity.getDataEpoch(),
                rangeId: null,
            };
        }
        if (extending && !anchor) {
            const current = this.getFocusPosition();
            if (
                current?.kind === 'cell' &&
                columns.includes(current.colId) &&
                this.isFocusProjectionCurrent()
            ) {
                const start = this.resolveRangeEndpoint(
                    { row: { displayIndex: current.displayIndex }, colId: current.colId },
                    'ui',
                );
                if (start) {
                    startIndex = start.displayIndex;
                    anchor = {
                        key: start.key,
                        sourceIndex:
                            start.key.kind === 'sourceIndex'
                                ? start.key.sourceIndex
                                : this.withIdentityErrors(
                                      'ui',
                                      () => this.rowModel.getSourceIndex(start.displayIndex)!,
                                  ),
                        dataEpoch: identity.getDataEpoch(),
                        rangeId: null,
                    };
                }
            }
        }
        if (startIndex === undefined) {
            startIndex = displayIndex;
            anchor = null;
        }
        const startKey = anchor?.key ?? end.key;
        const a = columns.indexOf(startKey.colId);
        const b = columns.indexOf(colId);
        const range = this.createCellRange(
            Math.min(startIndex, displayIndex),
            Math.max(startIndex, displayIndex),
            columns.slice(Math.min(a, b), Math.max(a, b) + 1),
            startKey,
            end.key,
            'ui',
            adding,
        );
        const previousRanges = model.getSnapshot().ranges;
        const activeIndex =
            extending && anchor?.rangeId
                ? previousRanges.findIndex((item) => item.rangeId === anchor.rangeId)
                : -1;
        const activeRange =
            activeIndex < 0 ? range : { ...range, rangeId: previousRanges[activeIndex].rangeId };
        const ranges = adding
            ? [...previousRanges, activeRange]
            : activeIndex < 0
              ? [activeRange]
              : previousRanges.map((item, index) => (index === activeIndex ? activeRange : item));
        let entries = model.getRowEntries();
        const rowGesture = selectRow && this.rowSelection !== false && !extending;
        if (rowGesture) {
            const row = { rowId, sourceIndex };
            const toggle = action === 'add';
            if (toggle && model.isRowSelected(rowId))
                entries = entries.filter((entry) => entry.rowId !== rowId);
            else if (!toggle || this.rowSelection.mode === 'single') entries = [row];
            else entries = [...entries, row];
        }
        // All participants validate before any focus, selection or scroll effect.
        const selection = model.prepareSelection(entries, ranges);
        const focusChange = this.focusModel.prepareFocus(focus);
        const nextSerial = previousRanges.some((item) => item.rangeId === activeRange.rangeId)
            ? undefined
            : this.nextRangeSerial(previousRanges);
        const nextAnchor = Object.freeze({
            key: startKey,
            sourceIndex: anchor?.sourceIndex ?? sourceIndex,
            dataEpoch: identity.getDataEpoch(),
            rangeId: activeRange.rangeId,
        });
        if (ensureVisible && !this.requestVisibility({ colId, displayIndex, alignment: 'nearest' }))
            return false;
        const previousState = this.getState();
        if (selection) model.commitPrepared(selection);
        if (focusChange) this.focusModel.commitPrepared(focusChange);
        if (selection) this.retainSelectedIdentities();
        if (nextSerial !== undefined) this.rangeSerial = nextSerial;
        this.cellAnchor = nextAnchor;
        if (rowGesture)
            this.rowAnchor = Object.freeze({
                rowId,
                sourceIndex,
                dataEpoch: identity.getDataEpoch(),
            });
        this.stampFocusProjection(focus);
        const committedVersion = selection || focusChange ? ++this.transactionVersion : undefined;
        if (this.hooks.focusDom) this.runDomFocus(this.hooks.focusDom);
        if (selection || focusChange) {
            this.hooks.scheduleRender();
            this.emitMutation(
                'ui',
                null,
                null,
                previousState,
                false,
                undefined,
                selection,
                focusChange,
                committedVersion,
            );
        }
        return true;
    }

    setCellRange(
        anchor: Readonly<CellAddress>,
        focus: Readonly<CellAddress>,
        add = false,
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        const model = this.assertCellSelection();
        if (typeof add !== 'boolean') throw new Error('Cell range add flag must be boolean');
        const start = this.resolveRangeEndpoint(anchor, source);
        const end = this.resolveRangeEndpoint(focus, source);
        if (!start || !end) return false;
        const columns = this.getSelectableColumns();
        const a = columns.indexOf(anchor.colId);
        const b = columns.indexOf(focus.colId);
        const range = this.createCellRange(
            Math.min(start.displayIndex, end.displayIndex),
            Math.max(start.displayIndex, end.displayIndex),
            columns.slice(Math.min(a, b), Math.max(a, b) + 1),
            start.key,
            end.key,
            source,
            add,
        );
        this.publishCellRange(model, range, add, source);
        return true;
    }

    selectAllCells(source: GridEventSource = 'ui'): void {
        this.assertCanMutate();
        this.selectExtentCells(this.getSelectableColumns(), source);
    }

    selectColumnCells(colId: string, source: GridEventSource = 'ui'): void {
        this.assertCanMutate();
        this.assertVisibleColumn(colId);
        if (!this.columnModel.hasColumn(colId))
            throw new Error('Utility columns cannot belong to cell ranges');
        this.selectExtentCells([colId], source);
    }

    private selectExtentCells(columns: readonly string[], source: GridEventSource): void {
        this.assertCanMutate();
        const model = this.assertCellSelection();
        if (this.cellSelection !== false && this.cellSelection.mode !== 'range')
            throw new Error('Cell select-all requires range mode');
        const count = this.captureDisplayedRowCount();
        if (count === 0 || columns.length === 0) return;
        if (isAsyncRowModel(this.rowModel)) {
            const rows = this.rowModel;
            const indices = Array.from(rows.getLoadedSourceIndices())
                .flatMap((index) => {
                    const display = rows.getDisplayIndex(index);
                    return display === undefined ? [] : [display];
                })
                .sort((a, b) => a - b);
            if (!indices.length) return;
            const first = indices[0];
            const last = indices.at(-1)!;
            const identity = this.getIdentityModel();
            const anchor: CellKey = {
                kind: 'id',
                rowId: identity.getRowId(rows.getSourceIndex(first)!)!,
                colId: columns[0],
            };
            const focus: CellKey = {
                kind: 'id',
                rowId: identity.getRowId(rows.getSourceIndex(last)!)!,
                colId: columns.at(-1)!,
            };
            this.publishCellRange(
                model,
                this.createCellRange(first, last, columns, anchor, focus, source, false),
                false,
                source,
            );
            return;
        }
        const identity = this.getIdentityModel();
        const startIndex =
            this.rowModel instanceof DirectRowModel ? 0 : this.rowModel.getSourceIndex(0)!;
        const endIndex =
            this.rowModel instanceof DirectRowModel
                ? count - 1
                : this.rowModel.getSourceIndex(count - 1)!;
        const key = (index: number, colId: string): Readonly<CellKey> =>
            this.rowModel instanceof DirectRowModel
                ? {
                      kind: 'sourceIndex',
                      sourceIndex: index,
                      dataEpoch: identity.getDataEpoch(),
                      colId,
                  }
                : { kind: 'id', rowId: identity.getRowId(index)!, colId };
        const [anchor, focus] = this.withIdentityErrors(source, () => [
            key(startIndex, columns[0]),
            key(endIndex, columns.at(-1)!),
        ]);
        const range = this.createCellRange(0, count - 1, columns, anchor, focus, source, false);
        this.publishCellRange(model, range, false, source);
    }

    clearCellSelection(source: GridEventSource = 'api'): void {
        this.assertCanMutate();
        this.cellAnchor = null;
        if (this.selectionModel)
            this.commitSelection(this.selectionModel.prepareRanges([]), source);
    }

    clearSelection(source: GridEventSource = 'api'): void {
        this.assertCanMutate();
        this.cellAnchor = null;
        this.rowAnchor = null;
        if (this.selectionModel)
            this.commitSelection(this.selectionModel.prepareSelection([], []), source);
    }

    private assertCellSelection(): SelectionModel {
        if (!this.selectionModel || this.cellSelection === false)
            throw new Error('Cell selection is disabled');
        return this.selectionModel;
    }

    private getSelectableColumns(): readonly string[] {
        const layout = this.columnModel.getLayoutSnapshot();
        return [...layout.start.columns, ...layout.center.columns, ...layout.end.columns]
            .filter((column) => column.kind !== 'selection')
            .map((column) => column.colId);
    }

    private resolveRangeEndpoint(
        cell: Readonly<CellAddress>,
        source: GridEventSource,
    ): { readonly displayIndex: number; readonly key: Readonly<CellKey> } | undefined {
        if (
            cell === null ||
            typeof cell !== 'object' ||
            Array.isArray(cell) ||
            Object.keys(cell).some((key) => key !== 'row' && key !== 'colId')
        )
            throw new Error('Cell address must contain only row and colId');
        this.assertVisibleColumn(cell.colId);
        if (!this.columnModel.hasColumn(cell.colId))
            throw new Error('Selection utility columns cannot belong to cell ranges');
        const row = this.resolveSelectionRow(cell.row, source);
        if (!row) return undefined;
        const displayIndex = this.withIdentityErrors(source, () =>
            this.rowModel.getDisplayIndex(row.sourceIndex),
        );
        if (displayIndex === undefined) return undefined;
        const key: CellKey =
            this.rowModel instanceof DirectRowModel
                ? {
                      kind: 'sourceIndex',
                      sourceIndex: row.sourceIndex,
                      dataEpoch: this.getIdentityModel().getDataEpoch(),
                      colId: cell.colId,
                  }
                : { kind: 'id', rowId: row.rowId, colId: cell.colId };
        return { displayIndex, key };
    }

    private createCellRange(
        first: number,
        last: number,
        colIds: readonly string[],
        anchor: Readonly<CellKey>,
        focus: Readonly<CellKey>,
        source: GridEventSource,
        add: boolean,
    ): Readonly<CellRangeState> {
        const identity = this.getIdentityModel();
        const previous = this.getSelectionState().ranges;
        const rangeId =
            !add && previous.length === 1
                ? previous[0].rangeId
                : `range-${this.nextRangeSerial(previous)}`;
        if (this.rowModel instanceof DirectRowModel)
            return {
                rangeId,
                colIds,
                anchor,
                focus,
                rows: {
                    kind: 'sourceIntervals',
                    dataEpoch: identity.getDataEpoch(),
                    intervals: [
                        {
                            first,
                            last,
                        },
                    ],
                },
            };
        const rowIds = this.withIdentityErrors(source, () => {
            const rows: SelectedRowEntry[] = [];
            const model = this.rowModel;
            const indices = isAsyncRowModel(model)
                ? Array.from(model.getLoadedSourceIndices()).flatMap((sourceIndex) => {
                      const displayIndex = model.getDisplayIndex(sourceIndex);
                      return displayIndex !== undefined &&
                          displayIndex >= first &&
                          displayIndex <= last
                          ? [displayIndex]
                          : [];
                  })
                : undefined;
            const include = (index: number): void => {
                const sourceIndex = this.rowModel.getSourceIndex(index)!;
                const rowId = identity.getRowId(sourceIndex);
                if (rowId !== undefined) rows.push({ rowId, sourceIndex });
            };
            if (indices) indices.forEach(include);
            else for (let index = first; index <= last; index++) include(index);
            rows.sort((a, b) => a.sourceIndex - b.sourceIndex);
            return rows.map((row) => row.rowId);
        });
        return { rangeId, rows: { kind: 'ids', rowIds }, colIds, anchor, focus };
    }

    private publishCellRange(
        model: SelectionModel,
        range: Readonly<CellRangeState>,
        add: boolean,
        source: GridEventSource,
    ): void {
        const change = model.prepareRanges(add ? [...model.getSnapshot().ranges, range] : [range]);
        if (!change) return;
        // Reserve creation identity before event callbacks, including failing listeners.
        if (!change.previousSelection.ranges.some((item) => item.rangeId === range.rangeId))
            this.rangeSerial = this.nextRangeSerial(change.previousSelection.ranges);
        this.commitSelection(change, source);
    }

    private nextRangeSerial(ranges: SelectionState['ranges']): number {
        const ids = new Set(ranges.map((range) => range.rangeId));
        let serial = this.rangeSerial + 1;
        while (ids.has(`range-${serial}`)) serial++;
        if (!Number.isSafeInteger(serial))
            throw new Error('Cell range identity sequence exhausted');
        return serial;
    }

    private assertRowSelection(): SelectionModel {
        if (!this.selectionModel || this.rowSelection === false)
            throw new Error('Row selection is disabled');
        return this.selectionModel;
    }

    private resolveSelectionRow(
        address: Readonly<RowAddress>,
        source: GridEventSource,
    ): SelectedRowEntry | undefined {
        assertRowAddress(address);
        return this.withIdentityErrors(source, () => {
            const identity = this.getIdentityModel();
            const sourceIndex =
                address.rowId !== undefined
                    ? identity.getSourceIndexById(address.rowId)
                    : this.rowModel.getSourceIndex(address.displayIndex);
            if (sourceIndex === undefined) return undefined;
            const data = this.rowModel.getSourceRow(sourceIndex);
            if (data === undefined) return undefined;
            const rowId = identity.getRowId(sourceIndex, data);
            return rowId === undefined ? undefined : { rowId, sourceIndex };
        });
    }

    private withIdentityErrors<R>(source: GridEventSource, operation: () => R): R {
        try {
            return this.runValueProcessing(operation);
        } catch (error) {
            if (error instanceof RowIdentityError) this.emitValueError(error, source);
            throw error;
        }
    }

    private commitSelection(
        change: Readonly<SelectionChange> | null,
        source: GridEventSource,
    ): void {
        if (!change) return;
        const previousState = this.getState();
        this.selectionModel!.commitPrepared(change);
        if (change.selection.ranges !== change.previousSelection.ranges) this.cellAnchor = null;
        this.retainSelectedIdentities();
        if (change.selection === change.previousSelection) return;
        this.hooks.scheduleRender();
        this.emitMutation(source, null, null, previousState, false, undefined, change);
    }

    private retainSelectedIdentities(): void {
        if (this.selectionModel)
            this.getIdentityModel().retainSourceIndices(
                this.selectionModel.getRowEntries().map((entry) => entry.sourceIndex),
            );
    }

    private prepareSelectionReconcile(
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
        source: GridEventSource,
        view?: Readonly<ClientDisplayView>,
        page?: Readonly<{ windowStart: number; windowLength: number }>,
    ): Readonly<SelectionChange> | null {
        const selection = this.selectionModel;
        if (!selection) return null;
        return this.withIdentityErrors(source, () => {
            const replacement = identity !== this.identityModel;
            let entries = selection.getRowEntries();
            if (replacement) {
                if (
                    !this.canRetainIdentity(identity) ||
                    (rows instanceof DirectRowModel && !rows.hasRowIdLookup())
                ) {
                    entries = [];
                } else {
                    const reconciled: SelectedRowEntry[] = [];
                    for (const entry of entries) {
                        const sourceIndex = identity.getSourceIndexById(entry.rowId);
                        if (sourceIndex !== undefined)
                            reconciled.push({ rowId: entry.rowId, sourceIndex });
                    }
                    entries = reconciled;
                }
            }
            if (
                this.rowSelection !== false &&
                !this.rowSelection.retainHiddenSelection &&
                entries.length
            ) {
                if (view) {
                    if (isAsyncRowModel(rows)) {
                        entries = entries.filter(
                            (entry) =>
                                entry.sourceIndex >= view.windowStart &&
                                entry.sourceIndex < view.windowStart + view.windowLength &&
                                rows.getSourceRow(entry.sourceIndex) !== undefined,
                        );
                    } else {
                        const selected = new Set(entries.map((entry) => entry.sourceIndex));
                        const visible = new Set<number>();
                        for (
                            let rank = view.windowStart;
                            rank < view.windowStart + view.windowLength;
                            rank++
                        ) {
                            const index = view.mapping?.[rank] ?? rank;
                            if (selected.has(index)) visible.add(index);
                            if (visible.size === selected.size) break;
                        }
                        entries = entries.filter((entry) => visible.has(entry.sourceIndex));
                    }
                } else if (rows instanceof ClientSideRowModel && page) {
                    entries = entries.filter(
                        (entry) =>
                            rows.getDisplayIndexInWindow(
                                entry.sourceIndex,
                                page.windowStart,
                                page.windowLength,
                            ) !== undefined,
                    );
                }
            }
            if (replacement) {
                const ranges = this.reconcileRanges(rows, identity);
                return selection.prepareSelection(entries, ranges, identity.getSelectionIdentity());
            }
            return selection.prepareRows(entries, identity.getSelectionIdentity());
        });
    }

    private reconcileRanges(
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
    ): SelectionState['ranges'] {
        if (!identity.isStable() && !isAsyncRowModel(rows))
            return this.canRetainIdentity(identity) ? this.getSelectionState().ranges : [];
        const result: Readonly<CellRangeState>[] = [];
        for (const range of this.getSelectionState().ranges) {
            // Direct coordinate cohorts belong to their old epoch, independently of stable IDs.
            if (range.rows.kind !== 'ids') continue;
            if (rows instanceof DirectRowModel && !rows.hasRowIdLookup()) continue;
            const surviving = range.rows.rowIds
                .flatMap((rowId) => {
                    const sourceIndex = identity.getSourceIndexById(rowId);
                    return sourceIndex === undefined ? [] : [{ rowId, sourceIndex }];
                })
                .sort((a, b) => a.sourceIndex - b.sourceIndex);
            if (surviving.length === 0) continue;
            const ids = new Set(surviving.map((row) => row.rowId));
            const recover = (key: Readonly<CellKey>, fallback: string): Readonly<CellKey> =>
                key.kind === 'id' && ids.has(key.rowId)
                    ? key
                    : { kind: 'id', rowId: fallback, colId: key.colId };
            result.push({
                ...range,
                rows: { kind: 'ids', rowIds: [...ids] },
                anchor: recover(range.anchor, surviving[0].rowId),
                focus: recover(range.focus, surviving.at(-1)!.rowId),
            });
        }
        return result;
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
        const previousEdit = change && !this.isEditedFocus(focus) ? this.editModel?.stop() : null;
        this.stampFocusProjection(focus);
        this.cellAnchor = null;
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
                ...(previousEdit
                    ? [this.createEditEvent(previousEdit, 'focusChange', source)]
                    : []),
                Object.freeze({
                    type: 'focusChanged',
                    source,
                    state: this.getState(),
                    transactionVersion: this.transactionVersion,
                    modelVersion: this.modelVersion,
                    layoutVersion: this.columnModel.getLayoutSnapshot().layoutVersion,
                    focusVersion: this.focusModel.getVersion(),
                    selectionVersion: this.selectionModel?.getVersion() ?? 0,
                    focus: change.focus,
                    previousFocus: change.previousFocus,
                }),
            ]);
        return true;
    }

    private stampFocusProjection(focus: Readonly<FocusPosition>): void {
        this.focusRowModelRevision = focus?.kind === 'cell' ? this.rowModelRevision : -1;
        this.focusDataVersion = this.rowModel.getDataVersion();
        this.focusMappingVersion = this.rowModel.getMappingVersion();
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
            version: 3,
            columns: this.columnModel.getColumnState(),
            selection: this.getSavedSelection(),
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
        const focus = this.prepareFocusReconcile(
            this.rowModel,
            this.getIdentityModel(),
            columns.layout,
            count,
            source,
        );
        this.columnModel.commitPrepared(columns);
        this.commitReconciledFocus(focus);
        this.finishMutation(
            source,
            this.stateModel.getCommittedState(),
            null,
            columns,
            previousState,
            false,
            presentation,
            null,
            focus,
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
            if (column.kind === 'selection') throw new Error('Selection column cannot be sized');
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

    getDatasourceState(): Readonly<DatasourceState> | null {
        const rows = this.rowModel;
        if (!isAsyncRowModel(rows)) return null;
        return Object.freeze({
            ...rows.getRemoteDataState(),
            rowModelType: rows.kind,
        }) as Readonly<DatasourceState>;
    }

    setRemoteDatasource(datasource: RemoteDatasource<T>): void {
        this.assertCanMutate();
        const rows = this.rowModel;
        if (!isAsyncRowModel(rows) || rows.kind === 'viewport')
            throw new Error('setRemoteDatasource requires infinite or serverSide row model');
        assertRemoteDatasource<T>(datasource);
        this.resetDatasource(rows.prepareRefresh(datasource));
    }
    setViewportDatasource(datasource: ViewportDatasource<T>): void {
        this.assertCanMutate();
        const rows = this.rowModel;
        if (!isAsyncRowModel(rows) || rows.kind !== 'viewport')
            throw new Error('setViewportDatasource requires viewport row model');
        assertViewportDatasource<T>(datasource);
        this.resetDatasource(rows.prepareRefresh(datasource));
    }
    setDatasourceContext(context: unknown): void {
        this.assertCanMutate();
        const rows = this.rowModel;
        if (!isAsyncRowModel(rows))
            throw new Error('Datasource context requires an asynchronous row model');
        this.resetDatasource(rows.prepareRefresh(undefined, { value: context }));
    }
    retryFailedRows(): void {
        this.assertCanMutate();
        const rows = this.rowModel;
        if (!isAsyncRowModel(rows)) throw new Error('Retry requires an asynchronous row model');
        if (rows.kind === 'viewport') this.resetDatasource(rows.prepareRefresh());
        else this.runValueProcessing(() => rows.retryFailedRows());
    }
    private resetDatasource(candidate: Readonly<PreparedRemoteState>): void {
        const previousState = this.getState();
        const change = paginationStatesEqual(previousState.pagination, candidate.pagination)
            ? null
            : this.stateModel.preparePatch({ version: 1, pagination: candidate.pagination });
        const identity = this.prepareIdentity(this.rowModel);
        const columns = this.prepareColumns(undefined, candidate.rowCount);
        const presentation = this.preparePresentation(
            change?.state ?? this.stateModel.getCommittedState(),
            columns,
            candidate.rowCount,
            candidate.totalRowCount,
        );
        const selection =
            this.selectionModel?.prepareSelection([], [], identity.getSelectionIdentity()) ?? null;
        const focus = this.focusModel.prepareReconcile({
            rowCount: candidate.rowCount,
            colIds: this.getReconciliationColumns(presentation.layout),
            previousColIds: this.getReconciliationColumns(this.columnModel.getLayoutSnapshot()),
            row: null,
        });
        this.runValueProcessing(candidate.commit);
        if (change) this.stateModel.commitPrepared(change);
        this.commitIdentity(identity);
        if (selection) this.selectionModel!.commitPrepared(selection);
        this.retainSelectedIdentities();
        if (columns) this.columnModel.commitPrepared(columns);
        this.commitReconciledFocus(focus);
        if (change?.paginationChanged) this.hooks.resetScrollTop();
        this.finishMutation(
            'api',
            change?.state ?? this.stateModel.getCommittedState(),
            change,
            null,
            previousState,
            true,
            presentation,
            selection,
            focus,
        );
    }

    /** Prepare metadata around accepted asynchronous rows, using the grid's one frame. */
    prepareDatasourceFrame(): Readonly<PreparedDatasourceFrame<T>> | null {
        const rows = this.rowModel;
        if (!isAsyncRowModel(rows) || !rows.consumeChanges()) return null;
        const previousState = this.getState();
        const pagination = rows.getPaginationState();
        const change = paginationStatesEqual(previousState.pagination, pagination)
            ? null
            : this.stateModel.preparePatch({ version: 1, pagination });
        const state = change?.state ?? this.stateModel.getCommittedState();
        const revision = rows.getDataVersion();
        const identity = this.getIdentityModel();
        identity.invalidateSourceCache();
        return Object.freeze({
            state,
            prepare: (
                layout: Readonly<ColumnLayoutSnapshot<T>>,
            ): { commit: () => void; emit: () => void } => {
                const entries =
                    this.selectionModel?.getRowEntries().flatMap((entry) => {
                        const sourceIndex = identity.getSourceIndexById(entry.rowId);
                        return sourceIndex === undefined
                            ? []
                            : [{ rowId: entry.rowId, sourceIndex }];
                    }) ?? [];
                const ranges = this.reconcileRanges(rows, identity);
                const selection =
                    this.selectionModel?.prepareSelection(
                        entries,
                        ranges,
                        identity.getSelectionIdentity(),
                    ) ?? null;
                const focus = this.prepareFocusReconcile(
                    rows,
                    identity,
                    layout,
                    rows.getDisplayedRowCount(),
                    'datasource',
                );
                let transactionVersion = -1;
                return {
                    commit: (): void => {
                        if (transactionVersion >= 0)
                            throw new Error('Datasource frame already committed');
                        if (this.rowModel !== rows || rows.getDataVersion() !== revision)
                            throw new Error('Stale datasource frame');
                        if (change) this.stateModel.commitPrepared(change);
                        if (selection) this.selectionModel!.commitPrepared(selection);
                        this.retainSelectedIdentities();
                        this.commitReconciledFocus(focus);
                        transactionVersion = ++this.transactionVersion;
                        this.modelVersion++;
                    },
                    emit: (): void => {
                        if (transactionVersion < 0)
                            throw new Error('Datasource frame was not committed');
                        const data = this.getDatasourceState();
                        if (data)
                            this.emitMutation(
                                'datasource',
                                change,
                                null,
                                previousState,
                                true,
                                undefined,
                                selection,
                                focus,
                                transactionVersion,
                                undefined,
                                undefined,
                                undefined,
                                data,
                            );
                    },
                };
            },
        });
    }

    getEditSession(): Readonly<EditSession> | null {
        return this.editModel?.getSnapshot() ?? null;
    }

    private isEditedFocus(focus: Readonly<FocusPosition>): boolean {
        const edit = this.getEditSession();
        return Boolean(
            edit &&
            focus?.kind === 'cell' &&
            focus.colId === edit.colId &&
            focus.displayIndex === edit.displayIndex &&
            (!this.getIdentityModel().hasExplicitIdentity() || focus.rowId === edit.rowId),
        );
    }

    startEditing(
        cell: Readonly<CellAddress>,
        source: GridEventSource = 'api',
        focus = false,
    ): boolean {
        this.assertCanMutate();
        if (
            !cell ||
            typeof cell !== 'object' ||
            Array.isArray(cell) ||
            Reflect.ownKeys(cell).some((key) => key !== 'row' && key !== 'colId')
        )
            throw new TypeError('Edit address requires row and colId');
        const colId = cell.colId;
        assertRowAddress(cell.row);
        const address: Readonly<RowAddress> =
            cell.row.rowId !== undefined
                ? { rowId: cell.row.rowId }
                : { displayIndex: cell.row.displayIndex! };
        const column = this.columnModel.getColumnById(colId);
        if (!column) throw new Error(`Unknown column "${colId}"`);
        if (!column.isVisible || column.kind === 'selection') return false;
        const displayIndex = this.resolveRowAddress(address, true);
        if (displayIndex === undefined) return false;
        let candidate: Omit<EditSession, 'token' | 'validationMessage'> | null;
        let editor: PreparedGridEditor | undefined;
        let focusChange: Readonly<FocusChange> | null = null;
        try {
            candidate = this.runValueProcessing(() => {
                const sourceIndex = this.rowModel.getSourceIndex(displayIndex);
                const data =
                    sourceIndex === undefined ? undefined : this.rowModel.getSourceRow(sourceIndex);
                if (sourceIndex === undefined || data === undefined) return null;
                const identity = this.getIdentityModel();
                const rowId = identity.getRowId(sourceIndex, data);
                if (rowId === undefined) return null;
                const dataEpoch = identity.getDataEpoch();
                const value = inspectEditableValue(
                    column,
                    Object.freeze({ data, colId, sourceIndex, rowId, dataEpoch, origin: 'edit' }),
                    this.valueService,
                    !(this.rowModel instanceof ClientSideRowModel),
                );
                const prepared =
                    value === null
                        ? null
                        : {
                              rowId,
                              colId,
                              sourceIndex,
                              displayIndex,
                              dataEpoch,
                              modelVersion: this.modelVersion,
                              initialValue: value.value,
                          };
                if (prepared) {
                    const preparedEditor = this.hooks.prepareEditor?.(
                        Object.freeze(prepared),
                        data,
                        column,
                    );
                    if (preparedEditor === false) return null;
                    editor = preparedEditor;
                }
                return prepared;
            });
            if (candidate && focus) {
                const position = {
                    kind: 'cell' as const,
                    rowId: this.getIdentityModel().hasExplicitIdentity()
                        ? candidate.rowId
                        : String(candidate.sourceIndex),
                    displayIndex: candidate.displayIndex,
                    colId: candidate.colId,
                };
                if (!this.hooks.canFocus) throw new Error('Grid focus bridge is not configured');
                if (!this.hooks.canFocus(position)) candidate = null;
                else {
                    focusChange = this.focusModel.prepareFocus(position);
                    if (
                        !this.requestVisibility({
                            colId: position.colId,
                            displayIndex: position.displayIndex,
                            alignment: 'nearest',
                        })
                    )
                        candidate = null;
                }
            }
        } catch (error) {
            const errors: unknown[] = [error];
            try {
                editor?.dispose();
            } catch (cleanup) {
                errors.push(cleanup);
            }
            this.emitValueErrors(
                errors.filter(
                    (entry): entry is GridValueError | RowIdentityError =>
                        entry instanceof GridValueError || entry instanceof RowIdentityError,
                ),
                source,
            );
            throw errors.length === 1
                ? error
                : new AggregateError(errors, 'Edit preparation and cleanup failed');
        }
        if (candidate === null) {
            try {
                editor?.dispose();
            } catch (error) {
                if (error instanceof GridValueError) this.emitValueError(error, source);
                throw error;
            }
            return false;
        }
        const previous = this.getEditSession();
        this.editModel ??= new EditModel();
        const session = this.editModel.start(candidate);
        editor?.accept(session);
        if (focus) {
            if (focusChange) this.focusModel.commitPrepared(focusChange);
            this.stampFocusProjection(this.focusModel.getCommittedFocus());
            this.cellAnchor = null;
        }
        this.publishEditChange(previous, 'start', source, focusChange);
        return true;
    }

    commitEditing(newValue: unknown): Readonly<CellMutationResult> | null {
        this.assertCanMutate();
        const session = this.getEditSession();
        if (!session) return null;
        this.committingEditToken = session.token;
        let result: Readonly<CellMutationResult>;
        try {
            result = this.applyCellChanges(
                [
                    {
                        cell: { row: { displayIndex: session.displayIndex }, colId: session.colId },
                        newValue,
                    },
                ],
                {
                    origin: 'edit',
                    dataEpoch: session.dataEpoch,
                    modelVersion: session.modelVersion,
                },
            );
        } finally {
            this.committingEditToken = null;
        }
        if (this.getEditSession()?.token !== session.token) return result;
        if (
            result.status === 'invalid' ||
            result.status === 'readonly' ||
            result.status === 'unavailable'
        ) {
            this.editModel!.invalidate(result.message);
            this.publishEditChange(session, 'validation', 'ui');
        } else {
            this.editModel!.stop();
            this.publishEditChange(session, result.status === 'stale' ? 'stale' : 'commit', 'ui');
        }
        return result;
    }

    invalidateEditing(message: string): void {
        this.assertCanMutate();
        if (typeof message !== 'string' || !message.trim())
            throw new TypeError('Edit validation message must be nonblank');
        const previous = this.getEditSession();
        if (!previous) return;
        this.editModel!.invalidate(message);
        this.publishEditChange(previous, 'validation', 'ui');
    }

    cancelEditing(
        reason: EditSessionChangeReason = 'cancel',
        source: GridEventSource = 'api',
    ): boolean {
        this.assertCanMutate();
        const previous = this.editModel?.stop();
        if (!previous) return false;
        this.publishEditChange(previous, reason, source);
        return true;
    }

    private createEditEvent(
        previousSession: Readonly<EditSession>,
        reason: EditSessionChangeReason,
        source: GridEventSource,
    ): Readonly<EditSessionChangedEvent> {
        return Object.freeze({
            type: 'editSessionChanged',
            source,
            state: this.getState(),
            ...this.getVersions(),
            session: this.getEditSession(),
            previousSession,
            reason,
        });
    }

    private publishEditChange(
        previousSession: Readonly<EditSession> | null,
        reason: EditSessionChangeReason,
        source: GridEventSource,
        focusChange: Readonly<FocusChange> | null = null,
    ): void {
        this.transactionVersion++;
        this.hooks.scheduleRender();
        this.emitEvents([
            Object.freeze({
                type: 'editSessionChanged',
                source,
                state: this.getState(),
                ...this.getVersions(),
                session: this.getEditSession(),
                previousSession,
                reason,
            }),
            ...(focusChange
                ? [
                      Object.freeze({
                          type: 'focusChanged' as const,
                          source,
                          state: this.getState(),
                          ...this.getVersions(),
                          focus: focusChange.focus,
                          previousFocus: focusChange.previousFocus,
                      }),
                  ]
                : []),
        ]);
    }

    getVersions(): Readonly<GridCommandVersions> {
        return Object.freeze({
            selectionVersion: this.selectionModel?.getVersion() ?? 0,
            focusVersion: this.focusModel.getVersion(),
            transactionVersion: this.transactionVersion,
            modelVersion: this.modelVersion,
            processingVersion: this.processingVersion,
            layoutVersion: this.columnModel.getLayoutSnapshot().layoutVersion,
        });
    }

    applyRowTransaction(
        transaction: Readonly<RowDataTransaction<T>>,
    ): Readonly<RowTransactionResult> {
        return this.applyRowTransactions([transaction]);
    }

    getHistoryState(): Readonly<HistoryState> {
        return (
            this.historyModel?.getState() ??
            Object.freeze({
                enabled: this.historyOptions !== false,
                undoCount: 0,
                redoCount: 0,
                retainedRows: 0,
                retainedCells: 0,
                version: 0,
            })
        );
    }

    getFillStamp(): string {
        const v = this.getVersions();
        return `${v.modelVersion}:${v.processingVersion}:${v.layoutVersion}:${v.selectionVersion}:${v.focusVersion}:${v.transactionVersion}`;
    }

    getFillSelection(): Readonly<FillSelection> | null {
        if (!this.fillOptions || !this.cellSelection || this.cellSelection.mode !== 'range')
            return null;
        const stamp = this.getFillStamp();
        if (this.fillSelectionCache?.stamp === stamp) return this.fillSelectionCache.value;
        this.fillSelectionCache = { stamp, value: null };
        if (this.getEditSession()) return null;
        const selection = this.getSelectionState();
        if (selection.ranges.length !== 1) return null;
        const options = this.fillOptions;
        let bounds: Readonly<FillSelection> | null;
        try {
            bounds = this.withIdentityErrors('ui', () => {
                const model = this.rowModel;
                const identity = this.getIdentityModel();
                const layout = this.columnModel.getLayoutSnapshot();
                const columns = [
                    ...layout.start.columns,
                    ...layout.center.columns,
                    ...layout.end.columns,
                ]
                    .filter((column) => column.kind !== 'selection')
                    .map((column) => column.colId);
                const targets = prepareClipboardTargets(
                    {
                        columns,
                        rowCount: model.getDisplayedRowCount(),
                        ranges: selection.ranges,
                        focus: null,
                        dataEpoch: identity.getDataEpoch(),
                        getDisplayIndexById: (id): number | undefined =>
                            identity.getDisplayIndexById(id),
                        getSourceIndex: (index): number | undefined =>
                            model instanceof DirectRowModel ? index : model.getSourceIndex(index),
                    },
                    options.maxCells,
                );
                if (
                    !targets ||
                    targets.cells.length !== targets.rows.length * targets.columns.length ||
                    targets.rows.at(-1)! - targets.rows[0] + 1 !== targets.rows.length ||
                    columns.indexOf(targets.columns.at(-1)!) -
                        columns.indexOf(targets.columns[0]) +
                        1 !==
                        targets.columns.length
                )
                    return null;
                return Object.freeze({
                    start: Object.freeze({
                        displayIndex: targets.rows[0],
                        colId: targets.columns[0],
                    }),
                    end: Object.freeze({
                        displayIndex: targets.rows.at(-1)!,
                        colId: targets.columns.at(-1)!,
                    }),
                });
            });
        } catch (error) {
            if (error instanceof RangeError) return null;
            throw error;
        }
        this.fillSelectionCache.value = bounds;
        return bounds;
    }

    fillSelectionFromKeyboard(axis: 'down' | 'right'): void {
        this.assertCanMutate();
        const target = this.getFillSelection();
        if (!target) {
            if (this.fillOptions && this.getSelectionState().ranges.length)
                this.emitDataCommandError(
                    'fill',
                    new Error('Fill requires one bounded rectangular selection'),
                    'ui',
                    'Fill',
                );
            return;
        }
        this.fillSelectionFromUi(
            {
                start: target.start,
                end:
                    axis === 'down'
                        ? { displayIndex: target.start.displayIndex, colId: target.end.colId }
                        : { displayIndex: target.end.displayIndex, colId: target.start.colId },
            },
            target,
        );
    }

    fillSelectionFromUi(source: Readonly<FillSelection>, target: Readonly<FillSelection>): void {
        const range = (value: Readonly<FillSelection>): Readonly<FillRange> => ({
            start: { row: { displayIndex: value.start.displayIndex }, colId: value.start.colId },
            end: { row: { displayIndex: value.end.displayIndex }, colId: value.end.colId },
        });
        try {
            const result = this.fillCells(range(source), range(target));
            if (
                result &&
                (result.status === 'readonly' ||
                    result.status === 'invalid' ||
                    result.status === 'unavailable')
            )
                this.emitDataCommandError('fill', new Error(result.message), 'ui', 'Fill');
        } catch (error) {
            if (error instanceof AggregateError) throw error;
            if (!(error instanceof GridValueError || error instanceof RowIdentityError))
                this.emitDataCommandError('fill', error, 'ui', 'Fill');
        }
    }

    fillCells(
        source: Readonly<FillRange>,
        target: Readonly<FillRange>,
    ): Readonly<CellMutationResult> | null {
        this.assertCanMutate();
        const options = this.fillOptions;
        if (!options) return null;
        let prepared:
            | { readonly changes: readonly Readonly<CellValueChange>[] }
            | { readonly result: Readonly<CellMutationResult> };
        try {
            prepared = this.runValueProcessing(() => {
                const model = this.rowModel;
                const identity = this.getIdentityModel();
                const layout = this.columnModel.getLayoutSnapshot();
                const plan = prepareFillPlan(
                    source,
                    target,
                    {
                        columns: [
                            ...layout.start.columns,
                            ...layout.center.columns,
                            ...layout.end.columns,
                        ]
                            .filter((column) => column.kind !== 'selection')
                            .map((column) => column.colId),
                        rowCount: model.getDisplayedRowCount(),
                        getDisplayIndexById: (id): number | undefined => {
                            if (!identity.hasExplicitIdentity())
                                throw new Error(
                                    'Fill row ID addressing requires explicit identity',
                                );
                            return identity.getDisplayIndexById(id);
                        },
                        getSourceIndex: (index): number | undefined =>
                            model instanceof DirectRowModel ? index : model.getSourceIndex(index),
                    },
                    options.maxCells,
                );
                if (!plan.targets.length)
                    return {
                        result: Object.freeze({ status: 'unchanged', changes: Object.freeze([]) }),
                    };
                const rows = new Map<number, T>();
                const values: unknown[] = [];
                for (const sample of plan.source) {
                    let data = rows.get(sample.sourceIndex);
                    if (data === undefined) {
                        data = model.getSourceRow(sample.sourceIndex);
                        if (data === undefined)
                            return {
                                result: Object.freeze({
                                    status: 'unavailable',
                                    index: values.length,
                                    message: 'Fill source row data unavailable',
                                }),
                            };
                        rows.set(sample.sourceIndex, data);
                    }
                    values.push(
                        this.valueService.getValue(
                            this.columnModel.getColumnById(sample.colId)!,
                            data,
                            sample.sourceIndex,
                        ),
                    );
                }
                return {
                    changes: Object.freeze(
                        plan.targets.map((item) =>
                            Object.freeze({ cell: item.cell, newValue: values[item.sample] }),
                        ),
                    ),
                };
            });
        } catch (error) {
            if (error instanceof GridValueError || error instanceof RowIdentityError)
                this.emitValueError(error, 'ui');
            throw error;
        }
        return 'result' in prepared
            ? prepared.result
            : this.applyCellChanges(prepared.changes, { origin: 'fill' });
    }

    clearHistory(): boolean {
        this.assertCanMutate();
        if (!this.historyModel?.clear()) return false;
        this.transactionVersion++;
        this.emitEvents([
            Object.freeze({
                type: 'historyChanged',
                source: 'api',
                state: this.getState(),
                ...this.getVersions(),
                reason: 'clear',
                history: this.getHistoryState(),
            }),
        ]);
        return true;
    }

    undo(source: GridEventSource = 'api'): Readonly<HistoryResult> {
        return this.replayHistory('undo', source);
    }

    redo(source: GridEventSource = 'api'): Readonly<HistoryResult> {
        return this.replayHistory('redo', source);
    }

    private replayHistory(
        direction: HistoryDirection,
        source: GridEventSource,
    ): Readonly<HistoryResult> {
        this.assertCanMutate();
        if (this.historyOptions === false) return Object.freeze({ status: 'disabled' });
        const replay = this.historyModel?.prepare(direction);
        if (!replay) return Object.freeze({ status: 'empty' });
        const previous = this.rowModel;
        if (!(previous instanceof ClientSideRowModel))
            throw new Error('History requires owned rows');
        const identity = this.getIdentityModel();
        const epoch = identity.getDataEpoch();
        if (epoch !== replay.record.value.dataEpoch) throw new Error('History data epoch is stale');
        const entry = replay.record.value;
        const delta = direction === 'undo' ? entry.inverse : entry.forward;
        const candidate = this.withIdentityErrors(source, () =>
            prepareClientRowTransactions(
                previous,
                identity,
                [{ remove: delta.remove, update: delta.update }],
                delta.insert,
            ),
        );
        let cellChanges: readonly Readonly<CellValueChangeRecord>[] | undefined;
        try {
            cellChanges =
                entry.cellChanges &&
                this.withIdentityErrors(source, () =>
                    Object.freeze(
                        entry.cellChanges!.map((change) => {
                            const rowId =
                                direction === 'undo' ? change.previousRowId : change.rowId;
                            const sourceIndex = candidate.identity.getSourceIndexById(rowId);
                            if (sourceIndex === undefined)
                                throw new Error('History cell identity unavailable');
                            return Object.freeze({
                                previousRowId:
                                    direction === 'undo' ? change.rowId : change.previousRowId,
                                rowId,
                                sourceIndex,
                                colId: change.colId,
                                oldValue: direction === 'undo' ? change.newValue : change.oldValue,
                                newValue: direction === 'undo' ? change.oldValue : change.newValue,
                            });
                        }),
                    ),
                );
        } catch (error) {
            if (candidate.kind === 'changed') candidate.identity.destroy();
            throw error;
        }
        const transaction = this.commitRowTransaction(
            previous,
            candidate,
            epoch,
            source,
            cellChanges ? { origin: direction, changes: cellChanges } : undefined,
            replay,
        );
        return Object.freeze({ status: 'applied', direction, transaction });
    }

    applyRowTransactions(
        transactions: readonly Readonly<RowDataTransaction<T>>[],
    ): Readonly<RowTransactionResult> {
        this.assertCanMutate();
        const previous = this.rowModel;
        if (!(previous instanceof ClientSideRowModel))
            throw new Error('Row transactions require an owned client row model');
        const previousIdentity = this.getIdentityModel();
        const previousEpoch = previousIdentity.getDataEpoch();
        const candidate = this.withIdentityErrors('api', () =>
            prepareClientRowTransactions(previous, previousIdentity, transactions),
        );
        return this.commitRowTransaction(previous, candidate, previousEpoch, 'api');
    }

    applyCellChanges(
        changes: readonly Readonly<CellValueChange>[],
        options: Readonly<CellMutationOptions> = {},
    ): Readonly<CellMutationResult> {
        this.assertCanMutate();
        const config = this.runValueProcessing(() => snapshotCellMutationOptions(options));
        const identity = this.getIdentityModel();
        const dataEpoch = identity.getDataEpoch();
        if (
            (config.dataEpoch !== undefined && config.dataEpoch !== dataEpoch) ||
            (config.modelVersion !== undefined && config.modelVersion !== this.modelVersion)
        )
            return Object.freeze({ status: 'stale' });
        const origin = config.origin!;
        const source = origin === 'api' ? 'api' : 'ui';
        let prepared: ReturnType<typeof prepareCellChanges<T>>;
        try {
            prepared = this.runValueProcessing(() =>
                prepareCellChanges(
                    changes,
                    config,
                    this.rowModel,
                    identity,
                    this.columnModel,
                    this.valueService,
                ),
            );
        } catch (error) {
            if (error instanceof GridValueError || error instanceof RowIdentityError)
                this.emitValueError(error, source);
            throw error;
        }
        const result = prepared.result;
        if (result.status === 'requested') {
            const session = this.getEditSession();
            const previousEdit =
                session?.token === this.committingEditToken ? this.editModel!.stop() : null;
            if (previousEdit) {
                // Request delivery is accepted before observers run, just like an owned commit.
                this.transactionVersion++;
                this.hooks.scheduleRender();
            }
            this.emitEvents([
                Object.freeze({
                    type: 'cellEditRequest',
                    source,
                    state: this.getState(),
                    ...this.getVersions(),
                    requestId: ++this.editRequestSerial,
                    dataEpoch,
                    origin,
                    changes: result.changes,
                }),
                ...(previousEdit ? [this.createEditEvent(previousEdit, 'commit', source)] : []),
            ]);
            return result;
        }
        if (result.status !== 'applied') return result;
        const previous = this.rowModel;
        if (!(previous instanceof ClientSideRowModel))
            throw new Error('Cell writes require owned rows');
        const candidate = this.withIdentityErrors(source, () =>
            prepareClientRowTransaction(previous, identity, { update: prepared.updates }),
        );
        let accepted: Readonly<CellMutationResult>;
        try {
            accepted = this.withIdentityErrors(source, () =>
                Object.freeze({
                    status: 'applied',
                    changes: Object.freeze(
                        result.changes.map((change) =>
                            Object.freeze({
                                ...change,
                                rowId: candidate.identity.getRowId(change.sourceIndex)!,
                            }),
                        ),
                    ),
                }),
            );
        } catch (error) {
            if (candidate.kind === 'changed') candidate.identity.destroy();
            throw error;
        }
        if (accepted.status !== 'applied') throw new Error('Invalid prepared cell result');
        this.commitRowTransaction(previous, candidate, dataEpoch, source, {
            origin,
            changes: accepted.changes,
        });
        return accepted;
    }

    private commitRowTransaction(
        previous: ClientSideRowModel<T>,
        candidate: Readonly<ClientRowTransactionCandidate<T>>,
        previousEpoch: string,
        source: GridEventSource,
        cellChanges?: Readonly<{
            origin: ValueChangeOrigin;
            changes: readonly Readonly<CellValueChangeRecord>[];
        }>,
        replay?: Readonly<HistoryReplay<RowHistoryEntry<T>>>,
    ): Readonly<RowTransactionResult> {
        let committed = false;
        try {
            const report = this.withIdentityErrors(source, () =>
                describeRowTransaction(candidate, previousEpoch),
            );
            if (candidate.kind === 'unchanged') return report;
            const previousState = this.getState();
            const state = this.stateModel.getCommittedState();
            const result = this.createClientView(candidate.rowModel, state, source);
            const processingVersion = this.processingVersion + 1;
            // This model is still unpublished; a later preparation failure discards it.
            candidate.rowModel.commitDisplayView(result.view, processingVersion, 'owned');
            const stateChange = paginationStatesEqual(state.pagination, result.pagination)
                ? null
                : this.stateModel.preparePatch({ version: 1, pagination: result.pagination });
            const columns = this.prepareColumns(undefined, result.view.windowLength);
            const presentation = this.preparePresentation(
                stateChange?.state ?? state,
                columns,
                result.view.windowLength,
                result.view.totalRowCount,
                candidate.rowModel,
            );
            const selection = this.prepareSelectionReconcile(
                candidate.rowModel,
                candidate.identity,
                source,
                result.view,
            );
            const focus = this.prepareFocusReconcile(
                candidate.rowModel,
                candidate.identity,
                presentation.layout,
                result.view.windowLength,
                source,
                result.view,
            );
            const commitRenderer = this.hooks.prepareRowTransaction
                ? this.runValueProcessing(() =>
                      this.hooks.prepareRowTransaction!(previous, candidate.rowModel),
                  )
                : undefined;
            const history =
                this.historyOptions !== false && !replay
                    ? this.withIdentityErrors(source, () =>
                          prepareRowHistory(
                              candidate,
                              previousEpoch,
                              this.historyOptions as Readonly<Required<HistoryOptions>>,
                              cellChanges?.changes,
                          ),
                      )
                    : null;
            committed = true;
            this.processingVersion = processingVersion;
            if (stateChange) this.stateModel.commitPrepared(stateChange);
            this.replaceRowModel(candidate.rowModel);
            this.commitIdentity(candidate.identity);
            if (selection) this.selectionModel!.commitPrepared(selection);
            this.retainSelectedIdentities();
            if (columns) this.columnModel.commitPrepared(columns);
            this.commitReconciledFocus(focus);
            this.cellAnchor = null;
            commitRenderer?.();
            if (stateChange?.paginationChanged) this.hooks.resetScrollTop();
            let historyReason: HistoryChangedEvent['reason'] | undefined;
            if (replay) {
                this.historyModel!.accept(replay);
                historyReason = replay.direction;
            } else if (history) {
                this.historyModel ??= new UndoRedoModel(
                    this.historyOptions as Readonly<Required<HistoryOptions>>,
                );
                this.historyModel.push(history, history);
                historyReason = 'record';
            } else if (this.historyModel?.clear()) {
                historyReason =
                    candidate.identity.getDataEpoch() === previousEpoch ? 'limit' : 'dataChange';
            }
            this.finishMutation(
                source,
                stateChange?.state ?? state,
                stateChange,
                null,
                previousState,
                true,
                presentation,
                selection,
                focus,
                report,
                cellChanges,
                historyReason,
            );
            return report;
        } catch (error) {
            if (!committed && candidate.kind === 'changed') candidate.identity.destroy();
            throw error;
        }
    }

    setRowData(rowData: readonly T[]): void {
        this.assertCanMutate();
        const previousState = this.getState();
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
        const selection = this.prepareSelectionReconcile(
            nextRowModel,
            identity,
            'api',
            result.view,
        );
        const focus = this.prepareFocusReconcile(
            nextRowModel,
            identity,
            presentation.layout,
            result.view.windowLength,
            'api',
            result.view,
        );
        nextRowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
        if (stateChange) this.stateModel.commitPrepared(stateChange);
        this.replaceRowModel(nextRowModel);
        this.commitIdentity(identity);
        if (selection) this.selectionModel!.commitPrepared(selection);
        this.retainSelectedIdentities();
        if (columns) this.columnModel.commitPrepared(columns);
        this.commitReconciledFocus(focus);
        if (stateChange?.paginationChanged) this.hooks.resetScrollTop();
        const historyReason = this.historyModel?.clear() ? 'dataChange' : undefined;
        this.finishMutation(
            'api',
            stateChange?.state ?? state,
            stateChange,
            null,
            previousState,
            true,
            presentation,
            selection,
            focus,
            undefined,
            undefined,
            historyReason,
        );
    }

    setRowSource(rowSource: RowSource<T>): void {
        this.assertCanMutate();
        const previousState = this.getState();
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
        const selection = this.prepareSelectionReconcile(nextRowModel, identity, 'api');
        const focus = this.prepareFocusReconcile(
            nextRowModel,
            identity,
            presentation.layout,
            count,
            'api',
        );
        this.replaceRowModel(nextRowModel);
        this.commitIdentity(identity);
        if (selection) this.selectionModel!.commitPrepared(selection);
        this.retainSelectedIdentities();
        if (stateChange) this.stateModel.commitPrepared(stateChange);
        if (columns) this.columnModel.commitPrepared(columns);
        this.commitReconciledFocus(focus);
        if (stateChange) this.hooks.resetScrollTop();
        const historyReason = this.historyModel?.clear() ? 'dataChange' : undefined;
        this.finishMutation(
            'api',
            stateChange?.state ?? this.stateModel.getSnapshot(),
            stateChange,
            null,
            previousState,
            true,
            presentation,
            selection,
            focus,
            undefined,
            undefined,
            historyReason,
        );
    }

    refreshRows(): void {
        this.assertCanMutate();
        if (isAsyncRowModel(this.rowModel)) {
            this.resetDatasource(this.rowModel.prepareRefresh());
            return;
        }
        const previousState = this.getState();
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
        const selection = this.prepareSelectionReconcile(
            this.rowModel,
            identity,
            'api',
            result?.view,
        );
        const focus = this.prepareFocusReconcile(
            this.rowModel,
            identity,
            presentation.layout,
            count,
            'api',
            result?.view,
        );
        if (result && this.rowModel instanceof ClientSideRowModel)
            this.rowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
        if (stateChange) this.stateModel.commitPrepared(stateChange);
        if (columns) this.columnModel.commitPrepared(columns);
        this.rowModel.invalidate();
        this.commitIdentity(identity);
        if (selection) this.selectionModel!.commitPrepared(selection);
        this.retainSelectedIdentities();
        this.commitReconciledFocus(focus);
        if (stateChange?.paginationChanged) this.hooks.resetScrollTop();
        const historyReason = this.historyModel?.clear() ? 'dataChange' : undefined;
        this.finishMutation(
            'api',
            stateChange?.state ?? this.stateModel.getSnapshot(),
            stateChange,
            null,
            previousState,
            true,
            presentation,
            selection,
            focus,
            undefined,
            undefined,
            historyReason,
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
        let candidateView: Readonly<ClientDisplayView> | undefined;
        let candidatePage: Readonly<{ windowStart: number; windowLength: number }> | undefined;
        let asyncIdentity: RowIdentityModel<T> | undefined;
        let asyncQueryChanged = false;
        if (requestedChange && isAsyncRowModel(this.rowModel)) {
            const candidate = this.rowModel.prepareState(requestedChange.state);
            change = this.normalizePaginationChange(requestedChange, candidate.pagination);
            finalRowCount = candidate.rowCount;
            totalRowCount = candidate.totalRowCount;
            asyncQueryChanged = candidate.queryChanged;
            if (candidate.queryChanged) asyncIdentity = this.prepareIdentity(this.rowModel);
            else
                candidateView = {
                    mapping: null,
                    totalRowCount: candidate.totalRowCount,
                    windowStart: candidate.pagination.enabled
                        ? candidate.pagination.page * candidate.pagination.pageSize
                        : 0,
                    windowLength: candidate.rowCount,
                };
            if (change) commitRows = candidate.commit;
        }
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
                candidatePage = projection;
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
                candidateView = result.view;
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
        if (!change && !columnChange) {
            if (input.selection !== undefined)
                this.commitSelection(
                    this.prepareRestoredSelection(
                        input.selection,
                        this.rowModel,
                        this.getIdentityModel(),
                        this.columnModel.getLayoutSnapshot(),
                        source,
                        true,
                    ),
                    source,
                );
            return;
        }
        const presentation = this.preparePresentation(
            change?.state ?? this.stateModel.getCommittedState(),
            columns,
            finalRowCount,
            totalRowCount,
        );
        if (
            asyncQueryChanged &&
            input.selection &&
            (input.selection.rowIds.length || input.selection.ranges.length)
        )
            throw new Error('Cannot restore unloaded selection while changing a remote query');
        const selection = asyncQueryChanged
            ? (this.selectionModel?.prepareSelection(
                  [],
                  [],
                  asyncIdentity!.getSelectionIdentity(),
              ) ?? null)
            : input.selection !== undefined
              ? this.prepareRestoredSelection(
                    input.selection,
                    this.rowModel,
                    this.getIdentityModel(),
                    presentation.layout,
                    source,
                    true,
                )
              : change
                ? this.prepareSelectionReconcile(
                      this.rowModel,
                      this.getIdentityModel(),
                      source,
                      candidateView,
                      candidatePage,
                  )
                : null;
        const focus = asyncQueryChanged
            ? this.focusModel.prepareReconcile({
                  rowCount: finalRowCount,
                  colIds: this.getReconciliationColumns(presentation.layout),
                  previousColIds: this.getReconciliationColumns(
                      this.columnModel.getLayoutSnapshot(),
                  ),
                  row: null,
              })
            : this.prepareFocusReconcile(
                  this.rowModel,
                  this.getIdentityModel(),
                  presentation.layout,
                  finalRowCount,
                  source,
                  candidateView,
                  candidatePage,
              );
        // Async commits can synchronously dispatch application AbortSignal listeners.
        // Keep their reentrant commands outside the accepted prepare/commit transaction.
        if (commitRows) this.runValueProcessing(commitRows);
        if (asyncIdentity) this.commitIdentity(asyncIdentity);
        if (change) this.stateModel.commitPrepared(change);
        if (columns) this.columnModel.commitPrepared(columns);
        if (selection) this.selectionModel!.commitPrepared(selection);
        if (selection) this.retainSelectedIdentities();
        this.commitReconciledFocus(focus);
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
            selection,
            focus,
        );
    }

    runDomFocus(operation: () => void): void {
        this.eventDispatchDepth++;
        try {
            operation();
        } finally {
            this.eventDispatchDepth--;
        }
    }

    runDatasourceCallback<R>(operation: () => R): R {
        // Synchronous viewport pushes already run inside the frame's demand guard.
        return this.valueProcessing ? operation() : this.runValueProcessing(operation);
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
            focusVersion: this.focusModel.getVersion(),
            selectionVersion: this.selectionModel?.getVersion() ?? 0,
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

    emitClipboardError(
        operation: 'clipboardRead' | 'clipboardWrite' | 'clipboardData',
        cause: unknown,
        source: GridEventSource,
    ): void {
        this.emitDataCommandError(operation, cause, source, 'Clipboard');
    }

    private emitDataCommandError(
        operation: NonNullable<GridErrorEvent['operation']>,
        cause: unknown,
        source: GridEventSource,
        label: string,
    ): void {
        if (this.destroyed) return;
        const error = cause instanceof Error ? cause : new Error(String(cause));
        try {
            this.emitEvents([
                Object.freeze({
                    type: 'error',
                    source,
                    state: this.getState(),
                    ...this.getVersions(),
                    operation,
                    message: error.message,
                }),
            ]);
        } catch (listenerError) {
            throw new AggregateError(
                [error, listenerError],
                `${label} error listener delivery failed`,
            );
        }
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
                focusVersion: this.focusModel.getVersion(),
                selectionVersion: this.selectionModel?.getVersion() ?? 0,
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
        this.historyModel?.destroy();
        this.historyModel = null;
        this.fillSelectionCache = null;
        this.destroyed = true;
        if (isAsyncRowModel(this.rowModel))
            this.runValueProcessing(() => {
                if (isAsyncRowModel(this.rowModel)) this.rowModel.destroy();
            });
        this.editModel?.stop();
        this.editModel = null;
        this.focusModel.destroy();
        this.selectionModel?.destroy();
        this.rowSummary = null;
        this.rowAnchor = null;
        this.cellAnchor = null;
        this.initialSelection = undefined;
        this.savedEmptySelection = null;
        this.emptySelection = null;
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
        selection?: Readonly<SelectionChange> | null,
        focus?: Readonly<FocusChange> | null,
        rowTransaction?: Readonly<RowTransactionResult>,
        cellChanges?: Readonly<{
            origin: ValueChangeOrigin;
            changes: readonly Readonly<CellValueChangeRecord>[];
        }>,
        historyReason?: HistoryChangedEvent['reason'],
    ): void {
        const committedVersion = ++this.transactionVersion;
        if (rowMutation) this.modelVersion++;
        if (presentation?.commit) presentation.commit();
        else this.hooks.updatePresentation(this.getState());
        this.hooks.scheduleRender();
        this.emitMutation(
            source,
            change,
            columns,
            previousState,
            rowMutation,
            presentation,
            selection,
            focus,
            committedVersion,
            rowTransaction,
            cellChanges,
            historyReason,
        );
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
            totalRowCount: totalRowCount ?? model.getTotalRowCount(),
            sourceRowCount: model.getSourceRowCount(),
        });
        const commit = this.hooks.preparePresentation
            ? this.runValueProcessing(() => this.hooks.preparePresentation!(candidate))
            : undefined;
        return Object.freeze({ ...candidate, commit });
    }

    private replaceRowModel(rowModel: OwnedRowModel<T>): void {
        const previous = this.rowModel;
        this.rowModel = rowModel;
        this.rowModelRevision++;
        this.hooks.onRowModelChanged?.(rowModel);
        if (previous !== rowModel && isAsyncRowModel(previous))
            this.runValueProcessing(() => previous.destroy());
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
        const previousEpoch = this.identityModel?.getDataEpoch();
        if (identity !== this.identityModel) this.rowAnchor = null;
        if (identity !== this.identityModel) this.identityModel?.destroy();
        this.identityModel = identity;
        if (previousEpoch !== undefined && previousEpoch !== identity.getDataEpoch())
            this.hooks.onDataEpochChanged?.();
        this.emptySelection = null;
        this.savedEmptySelection = null;
        if ((this.rowSelection !== false || this.cellSelection !== false) && !this.selectionModel)
            this.selectionModel = new SelectionModel(
                this.rowSelection === false ? false : this.rowSelection.mode,
                identity.getSelectionIdentity(),
                this.cellSelection,
            );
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

    private canRetainIdentity(identity: RowIdentityModel<T>): boolean {
        return (
            identity.isStable() || identity.getDataEpoch() === this.identityModel?.getDataEpoch()
        );
    }

    assertCanMutate(): void {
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
        selection?: Readonly<SelectionChange> | null,
        focus?: Readonly<FocusChange> | null,
        committedVersion?: number,
        rowTransaction?: Readonly<RowTransactionResult>,
        cellChanges?: Readonly<{
            origin: ValueChangeOrigin;
            changes: readonly Readonly<CellValueChangeRecord>[];
        }>,
        historyReason?: HistoryChangedEvent['reason'],
        datasource?: Readonly<DatasourceState>,
    ): void {
        const transactionVersion = committedVersion ?? ++this.transactionVersion;
        const modelVersion =
            rowMutation && committedVersion === undefined ? ++this.modelVersion : this.modelVersion;
        const state = this.getState();
        const layoutVersion = this.columnModel.getLayoutSnapshot().layoutVersion;
        const base = {
            source,
            state,
            transactionVersion,
            modelVersion,
            layoutVersion,
            focusVersion: this.focusModel.getVersion(),
            selectionVersion: this.selectionModel?.getVersion() ?? 0,
        } as const;
        const events: GridEventMap[GridEventType][] = [];

        if (
            this.getEditSession() &&
            (rowMutation || columns || (focus && !this.isEditedFocus(focus.focus)))
        ) {
            const previous = this.editModel!.stop()!;
            events.push(
                this.createEditEvent(
                    previous,
                    this.committingEditToken === previous.token
                        ? 'commit'
                        : columns
                          ? 'columnChange'
                          : rowMutation
                            ? 'dataChange'
                            : 'focusChange',
                    source,
                ),
            );
        }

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
        const changedSelection =
            selection?.selection !== selection?.previousSelection ? selection : null;
        if (changedSelection)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'selectionChanged',
                    selection: changedSelection.selection,
                    previousSelection: changedSelection.previousSelection,
                }),
            );
        if (focus)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'focusChanged',
                    focus: focus.focus,
                    previousFocus: focus.previousFocus,
                }),
            );
        if (change || columns || changedSelection) {
            events.push(
                Object.freeze({
                    ...base,
                    type: 'stateChanged',
                    previousState:
                        previousState ??
                        Object.freeze({
                            ...change!.previousState,
                            version: 3,
                            columns: state.columns,
                            selection: this.getSavedSelection(),
                        }),
                }),
            );
        }
        if (rowTransaction)
            events.push(
                Object.freeze({ ...base, type: 'rowDataChanged', transaction: rowTransaction }),
            );
        if (cellChanges)
            events.push(Object.freeze({ ...base, type: 'cellValuesChanged', ...cellChanges }));
        if (historyReason)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'historyChanged',
                    reason: historyReason,
                    history: this.getHistoryState(),
                }),
            );
        if (rowMutation)
            events.push(
                Object.freeze({
                    ...base,
                    type: 'modelUpdated',
                    rowCount: presentation?.rowCount ?? this.rowModel.getDisplayedRowCount(),
                    totalRowCount: presentation?.totalRowCount ?? this.rowModel.getTotalRowCount(),
                }),
            );
        if (datasource) {
            events.push(Object.freeze({ ...base, type: 'datasourceChanged', data: datasource }));
            const failures =
                datasource.rowModelType === 'viewport'
                    ? datasource.error
                        ? [
                              {
                                  key: `${datasource.generation}:${datasource.error}`,
                                  message: datasource.error,
                              },
                          ]
                        : []
                    : datasource.blocks
                          .filter((block) => block.status === 'error')
                          .map((block) => ({
                              key: `${datasource.generation}:${block.startRow}:${block.error}`,
                              message: block.error ?? 'Datasource block failed',
                          }));
            const previous = this.reportedDatasourceErrors;
            this.reportedDatasourceErrors = new Set(failures.map((failure) => failure.key));
            for (const failure of failures)
                if (!previous.has(failure.key))
                    events.push(
                        Object.freeze({
                            ...base,
                            type: 'error',
                            operation: 'datasource',
                            message: failure.message,
                        }),
                    );
        }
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

function describeRowTransaction<T extends object>(
    candidate: Readonly<ClientRowTransactionCandidate<T>>,
    previousDataEpoch: string,
): Readonly<RowTransactionResult> {
    return Object.freeze({
        status: candidate.kind === 'changed' ? 'applied' : 'unchanged',
        previousDataEpoch,
        dataEpoch: candidate.identity.getDataEpoch(),
        added: Object.freeze(
            candidate.added.map((item) =>
                Object.freeze({
                    rowId: candidate.identity.getRowId(item.sourceIndex)!,
                    sourceIndex: item.sourceIndex,
                }),
            ),
        ),
        updated: Object.freeze(
            candidate.updated.map((item) =>
                Object.freeze({
                    previousRowId: item.rowId,
                    rowId: candidate.identity.getRowId(item.sourceIndex)!,
                    previousSourceIndex: item.previousSourceIndex,
                    sourceIndex: item.sourceIndex,
                }),
            ),
        ),
        removed: Object.freeze(
            candidate.removed.map((item) =>
                Object.freeze({
                    rowId: item.rowId,
                    sourceIndex: item.sourceIndex,
                }),
            ),
        ),
    });
}

function assertRowAddress(address: Readonly<RowAddress>): void {
    if (address === null || typeof address !== 'object' || Array.isArray(address))
        throw new Error('Row address requires a display index or identity');
    const keys = Object.keys(address);
    if (keys.length !== 1 || (keys[0] !== 'displayIndex' && keys[0] !== 'rowId'))
        throw new Error('Row address requires exactly one display index or identity');
    if (keys[0] === 'rowId') {
        if (typeof address.rowId !== 'string' || address.rowId.length === 0)
            throw new Error('Row address identity must be nonempty');
    } else if (
        address.displayIndex === undefined ||
        !Number.isSafeInteger(address.displayIndex) ||
        address.displayIndex < 0
    )
        throw new Error('Row address requires a non-negative safe display index');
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
