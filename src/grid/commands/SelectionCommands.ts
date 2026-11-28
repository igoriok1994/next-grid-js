import type { CommandTransactions } from './CommandTransactions';
import type { CellSpanCommands } from './CellSpanCommands';
import type { HierarchyCommands } from './HierarchyCommands';
import type { PivotCommands } from './PivotCommands';
import type { ViewportCommands } from './ViewportCommands';
import type { ColumnCommands } from './ColumnCommands';
import type {
    GridCommandPipeline,
    PreparedInteractionSource,
    PreparedSelectionSource,
    RowSelectionSummary,
} from '../GridCommandPipeline';
import { assertRowAddress } from './GridCommandSupport.ts';
import type { ColumnLayoutSnapshot } from '../../model/ColumnLayout.ts';
import { type PreparedSpanChange } from './GridSpanCommands.ts';
import { type SpanProjection } from '../../model/SpanIndex.ts';
import {
    ClientSideRowModel,
    DirectRowModel,
    type ClientDisplayView,
} from '../../model/RowModel.ts';
import type { OwnedRowModel } from '../../model/RowModel.ts';
import { isAsyncRowModel } from '../../model/AsyncRowModel.ts';
import { RowIdentityModel } from '../../model/RowIdentityModel.ts';
import { getReachableLeafIds } from '../../model/GridNavigation.ts';
import {
    prepareSelectionReconciliation,
    prepareSelectionRestore,
    reconcileIdentityRanges,
} from '../SelectionReconciliation.ts';
import {
    SelectionModel,
    CellEligibilityError,
    assertSelectionStateVersion,
    type SelectionChange,
    type SelectedRowEntry,
    type SelectionHierarchyContext,
} from '../../model/SelectionModel.ts';
import type {
    GridEventSource,
    RowAddress,
    CellKey,
    CellRangeState,
    FocusPosition,
    SelectionState,
} from '../../types.ts';
import type { SelectionStateV3 } from '../../types';
import type { HierarchyAddressView } from '../../data/hierarchy/HierarchyView';
import { RemoteHierarchyView } from '../../data/hierarchy/RemoteHierarchyView.ts';
import { RemoteRowModel } from '../../model/RemoteRowModel.ts';
import {
    createSelectionHierarchyContext,
    prepareHierarchySelectionParticipant,
} from './GridHierarchyCommands.ts';
import type { DisplayCellAddress } from '../../types';
import type { PreparedPresentation } from '../GridCommandContext';
import { DISABLED_ROW_SELECTION } from './GridCommandSupport.ts';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by SelectionCommands; the pipeline remains their owner. */
export interface SelectionCommandsHost<T extends object> {
    readonly acceptRemoteHierarchyOwner: HierarchyCommands<T>['acceptRemoteHierarchyOwner'];
    readonly assertCanMutate: Pipeline<T>['assertCanMutate'];
    readonly assertVisibleColumn: ViewportCommands<T>['assertVisibleColumn'];
    readonly canRetainIdentity: Pipeline<T>['canRetainIdentity'];
    readonly captureDisplayedRowCount: ColumnCommands<T>['captureDisplayedRowCount'];
    cellAnchor: Pipeline<T>['cellAnchor'];
    readonly cellSelection: Pipeline<T>['cellSelection'];
    readonly clearRemoteReadView: HierarchyCommands<T>['clearRemoteReadView'];
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly commitIdentity: Pipeline<T>['commitIdentity'];
    readonly commitPivotInteraction: PivotCommands<T>['commitPivotInteraction'];
    readonly destroyed: Pipeline<T>['destroyed'];
    readonly emitMutation: CommandTransactions<T>['emitMutation'];
    emptySelection: Pipeline<T>['emptySelection'];
    eventDispatchDepth: Pipeline<T>['eventDispatchDepth'];
    readonly focusModel: Pipeline<T>['focusModel'];
    readonly getDisplayedPivotNode: PivotCommands<T>['getDisplayedPivotNode'];
    readonly getFocusPosition: Pipeline<T>['getFocusPosition'];
    readonly getHierarchyView: HierarchyCommands<T>['getHierarchyView'];
    readonly getIdentityModel: Pipeline<T>['getIdentityModel'];
    readonly getPivotView: PivotCommands<T>['getPivotView'];
    readonly getSpanProjection: CellSpanCommands<T>['getSpanProjection'];
    readonly getState: Pipeline<T>['getState'];
    hierarchy: Pipeline<T>['hierarchy'];
    readonly hierarchyContentPresentation: HierarchyCommands<T>['hierarchyContentPresentation'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly identityModel: Pipeline<T>['identityModel'];
    readonly initialSelection: Pipeline<T>['initialSelection'];
    readonly isFocusProjectionCurrent: Pipeline<T>['isFocusProjectionCurrent'];
    readonly modelVersion: Pipeline<T>['modelVersion'];
    readonly navigationCommands: Pipeline<T>['navigationCommands'];
    readonly pivotCellAt: PivotCommands<T>['pivotCellAt'];
    readonly processingVersion: Pipeline<T>['processingVersion'];
    readonly requestVisibility: ViewportCommands<T>['requestVisibility'];
    rowAnchor: Pipeline<T>['rowAnchor'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly rowSelection: Pipeline<T>['rowSelection'];
    readonly runDatasourceCallback: Pipeline<T>['runDatasourceCallback'];
    readonly runDomFocus: Pipeline<T>['runDomFocus'];
    readonly runValueProcessing: Pipeline<T>['runValueProcessing'];
    savedEmptySelection: Pipeline<T>['savedEmptySelection'];
    selectionModel: Pipeline<T>['selectionModel'];
    readonly setPivotCellRange: PivotCommands<T>['setPivotCellRange'];
    transactionVersion: Pipeline<T>['transactionVersion'];
    readonly withIdentityErrors: Pipeline<T>['withIdentityErrors'];
}

/** Cell, row and range selection, Select All, and selection restore/reconciliation across projection changes. Focus and selection changes that are already atomic commit together through the pipeline. */
export class SelectionCommands<T extends object> {
    private readonly host: SelectionCommandsHost<T>;
    rangeSerial = 0;
    rowSummary: { stamp: string; value: Readonly<RowSelectionSummary> } | null = null;

    constructor(host: SelectionCommandsHost<T>) {
        this.host = host;
    }

    getCheckboxColumnId(layout: Readonly<ColumnLayoutSnapshot<T>>): string | null {
        const options = this.host.rowSelection;
        if (!options || !options.showCheckbox) return null;
        const columns = [...layout.start.columns, ...layout.center.columns, ...layout.end.columns];
        if (options.checkboxPlacement === 'selectionColumn')
            return columns.find((column) => column.kind === 'selection')?.colId ?? null;
        if (options.checkboxColId !== undefined)
            return columns.some((column) => column.colId === options.checkboxColId)
                ? options.checkboxColId
                : null;
        return columns.find((column) => column.kind !== 'hierarchy')?.colId ?? null;
    }

    getSelectionState(): Readonly<SelectionState> {
        if (this.host.selectionModel) return this.host.selectionModel.getSnapshot();
        return (this.host.emptySelection ??= Object.freeze({
            version: this.host.hierarchy ? 2 : 1,
            rowIdentity: this.host.getIdentityModel().getSelectionIdentity(),
            rowIds: Object.freeze([]),
            ranges: Object.freeze([]),
        }));
    }

    getActiveSelectionState(): Readonly<SelectionState | SelectionStateV3> {
        return this.host.getPivotView()
            ? (this.host.selectionModel?.getResultSnapshot() ??
                  Object.freeze({ version: 3, ranges: Object.freeze([]) }))
            : this.getSelectionState();
    }

    getSavedSelection(): Readonly<SelectionState> {
        if (!this.host.identityModel)
            return Object.freeze({
                version: 1,
                rowIdentity: Object.freeze({ kind: 'stable' }),
                rowIds: Object.freeze([]),
                ranges: Object.freeze([]),
            });
        const selection = this.getSelectionState();
        if (selection.rowIdentity.kind === 'stable') return selection;
        return (this.host.savedEmptySelection ??= Object.freeze({
            ...selection,
            rowIds: Object.freeze([]),
            ranges: Object.freeze([]),
        }));
    }

    prepareInitialSelection(
        identity: RowIdentityModel<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        presentation?: Readonly<PreparedPresentation<T>>,
    ): {
        model: SelectionModel | null;
        change: Readonly<SelectionChange> | null;
    } {
        const model =
            this.host.rowSelection === false && this.host.cellSelection === false
                ? null
                : new SelectionModel(
                      this.host.rowSelection === false ? false : this.host.rowSelection.mode,
                      identity.getSelectionIdentity(),
                      this.host.cellSelection,
                  );
        const change =
            this.host.initialSelection === undefined
                ? null
                : this.prepareRestoredSelection(
                      this.host.initialSelection,
                      this.host.rowModel,
                      identity,
                      layout,
                      'stateRestore',
                      true,
                      model,
                  );
        return {
            model,
            change: presentation?.fullWidth
                ? this.prepareContentSelection(change, presentation, identity, model, true)
                : change,
        };
    }

    applySelectionState(state: Readonly<SelectionState>, source: GridEventSource = 'api'): void {
        if (this.host.getPivotView()) throw new Error('Pivot selection requires result addresses');
        this.host.assertCanMutate();
        const captured = this.captureSelectionRestore(state);
        const pending = this.prepareSelectionSource(source);
        const change = this.prepareRestoredSelection(
            captured,
            this.host.rowModel,
            pending?.identity ?? this.host.getIdentityModel(),
            this.host.columnModel.getLayoutSnapshot(),
            source,
            false,
        );
        const selection = this.prepareSpanSelection(
            {
                layout: this.host.columnModel.getLayoutSnapshot(),
                spans: { projection: this.host.getSpanProjection() },
            },
            source,
            change,
            pending?.model ?? this.host.selectionModel,
        );
        this.commitSelection(selection, source, pending);
    }

    prepareRestoredSelection(
        state: Readonly<SelectionState>,
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        source: GridEventSource,
        saved: boolean,
        model: SelectionModel | null = this.host.selectionModel,
        hierarchyView: HierarchyAddressView<T> | null = this.host.getHierarchyView(),
    ): Readonly<SelectionChange> | null {
        // Hidden leaves remain valid cohort members; layout controls only paint.
        void layout;
        return this.host.withIdentityErrors(source, () => {
            if (this.host.hooks.assertCellRows)
                for (const range of state.ranges) {
                    const cohort = range.rows;
                    if (cohort.kind === 'ids') {
                        for (const id of cohort.rowIds) {
                            const sourceIndex = identity.getSourceIndexById(id);
                            if (sourceIndex === undefined) continue;
                            const rank = hierarchyView
                                ? hierarchyView.getSourceDisplayIndex(sourceIndex)
                                : rows.getDisplayIndex(sourceIndex);
                            if (rank !== undefined) this.host.hooks.assertCellRows(rank, rank);
                            else if (this.host.hooks.assertCellSource) {
                                const data = rows.getSourceRow(sourceIndex);
                                if (data === undefined)
                                    throw new Error('Cell operand row is unavailable');
                                const key = hierarchyView?.getSourceNodeKey(sourceIndex);
                                const rowId = identity.isStable()
                                    ? identity.getRowId(sourceIndex, data)
                                    : undefined;
                                const address = key
                                    ? Object.freeze({ kind: 'node' as const, key })
                                    : rowId !== undefined
                                      ? Object.freeze({ rowId })
                                      : Object.freeze({
                                            kind: 'source' as const,
                                            sourceIndex,
                                            dataEpoch: identity.getDataEpoch(),
                                        });
                                this.host.hooks.assertCellSource(
                                    sourceIndex,
                                    Object.freeze({
                                        kind: 'data',
                                        data,
                                        sourceIndex,
                                        dataVersion: rows.getDataVersion(),
                                        address,
                                    }),
                                );
                            }
                        }
                    } else if (cohort.kind === 'sourceIntervals')
                        for (const interval of cohort.intervals)
                            this.host.hooks.assertCellRows(interval.first, interval.last);
                }
            return prepareSelectionRestore({
                state,
                rows,
                identity,
                saved,
                model,
                hierarchyView,
                rowSelection: this.host.rowSelection,
                cellSelection: this.host.cellSelection,
                columns: this.host.columnModel,
                getHierarchyContext: (view) => this.selectionHierarchyContext(view),
            });
        });
    }

    captureSelectionRestore(state: Readonly<SelectionState>): Readonly<SelectionState> {
        return this.host.runValueProcessing(() => {
            assertSelectionStateVersion(state);
            if (this.host.rowSelection === false && state.rowIds.length)
                throw new Error('Row selection is disabled');
            if (this.host.cellSelection === false && state.ranges.length)
                throw new Error('Cell selection is disabled');
            return structuredClone(state);
        });
    }

    selectionHierarchyContext(view: HierarchyAddressView<T>): Readonly<SelectionHierarchyContext> {
        return createSelectionHierarchyContext(view);
    }

    prepareHierarchySelection(
        view: HierarchyAddressView<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        source: GridEventSource,
        restore?: Readonly<SelectionState>,
        presentation?: Readonly<PreparedPresentation<T>>,
    ): {
        readonly model: SelectionModel | null;
        readonly change: Readonly<SelectionChange> | null;
    } {
        const prepared = prepareHierarchySelectionParticipant({
            view,
            acceptedModel: this.host.selectionModel,
            acceptedIdentity: this.host.identityModel,
            rowSelection: this.host.rowSelection,
            cellSelection: this.host.cellSelection,
            restore,
            canRetain: (identity): boolean => this.host.canRetainIdentity(identity),
            reconcileRanges: (rows, identity): SelectionState['ranges'] =>
                this.reconcileRanges(rows, identity),
            prepareRestore: (state, rows, identity, model): Readonly<SelectionChange> | null =>
                this.prepareRestoredSelection(
                    state,
                    rows,
                    identity,
                    layout,
                    source,
                    true,
                    model,
                    view,
                ),
            runIdentity: <R>(work: () => R): R => this.host.withIdentityErrors(source, work),
        });
        const content = presentation ?? this.host.hierarchyContentPresentation(view, layout);
        if (!content?.fullWidth) return prepared;
        return {
            model: prepared.model,
            change: this.host.runDatasourceCallback(() =>
                this.prepareContentSelection(
                    prepared.change,
                    content,
                    view.getIdentity(),
                    prepared.model,
                    restore !== undefined,
                ),
            ),
        };
    }

    prepareContentSelection(
        base: Readonly<SelectionChange> | null,
        presentation: Readonly<PreparedPresentation<T>> | undefined,
        identity: RowIdentityModel<T>,
        model = this.host.selectionModel,
        reject = false,
    ): Readonly<SelectionChange> | null {
        const kinds = presentation?.fullWidth;
        const state = base?.selection ?? model?.getSnapshot();
        if (!model || !kinds || !state?.ranges.length) return base;
        const ids = new Set<string>();
        const sources = new Set<number>(kinds.sourceIndices);
        const ranks: number[] = [];
        for (const rank of kinds.ranks) {
            const params = presentation?.getHeightRow?.(rank);
            if (!params) continue;
            ranks.push(rank);
            sources.add(params.sourceIndex);
            const id = identity.getRowId(params.sourceIndex, params.data);
            if (id !== undefined) ids.add(id);
        }
        const kept = state.ranges.filter((range) => {
            const cohort = range.rows;
            if (cohort.kind === 'ids')
                return !cohort.rowIds.some((id) => {
                    if (ids.has(id)) return true;
                    if (!kinds.sourceIndices || !sources.size) return false;
                    const source = identity.getSourceIndexById(id);
                    return source !== undefined && sources.has(source);
                });
            if (cohort.kind === 'sourceIntervals')
                return ![...sources].some((source) =>
                    cohort.intervals.some(
                        (interval) => source >= interval.first && source <= interval.last,
                    ),
                );
            if (range.anchor.kind !== 'node' || range.focus.kind !== 'node') return false;
            const a = presentation?.heightHierarchy?.getNodeDisplayIndex(range.anchor.node.key);
            const b = presentation?.heightHierarchy?.getNodeDisplayIndex(range.focus.node.key);
            return (
                a === undefined ||
                b === undefined ||
                !ranks.some((rank) => rank >= Math.min(a, b) && rank <= Math.max(a, b))
            );
        });
        if (kept.length === state.ranges.length) return base;
        if (reject) throw new Error('Restored cell ranges intersect full-width rows');
        return model.prepareRanges(kept, base ?? undefined);
    }

    getSelectionModel(): SelectionModel | null {
        return this.host.selectionModel;
    }

    getRowSelectionSummary(): Readonly<RowSelectionSummary> {
        if (this.host.getPivotView()) return DISABLED_ROW_SELECTION;
        if (
            !this.host.selectionModel ||
            this.host.rowSelection === false ||
            this.host.rowSelection.mode !== 'multiple' ||
            (!(this.host.rowModel instanceof ClientSideRowModel) &&
                !isAsyncRowModel(this.host.rowModel))
        )
            return DISABLED_ROW_SELECTION;
        const sourceRevision =
            this.host.rowModel instanceof RemoteRowModel
                ? this.host.rowModel.getChangeVersion()
                : isAsyncRowModel(this.host.rowModel)
                  ? this.host.rowModel.getDataVersion()
                  : 0;
        const stamp = `${this.host.modelVersion}:${this.host.processingVersion}:${this.host.selectionModel.getVersion()}:${sourceRevision}`;
        if (this.rowSummary?.stamp === stamp) return this.rowSummary.value;
        if (isAsyncRowModel(this.host.rowModel)) {
            const identity =
                this.host.getHierarchyView()?.getIdentity() ?? this.host.getIdentityModel();
            const loaded = Array.from(this.host.rowModel.getLoadedSourceIndices());
            const selected = loaded.filter((index) => {
                const id = identity.getRowId(index);
                return id !== undefined && this.host.selectionModel!.isRowSelected(id);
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
        const count =
            this.host.hierarchy?.getCounts().eligibleRows ?? this.host.rowModel.getTotalRowCount();
        let selected = 0;
        for (const entry of this.host.selectionModel.getRowEntries())
            if (
                this.host.hierarchy
                    ? this.host.hierarchy.isSourceEligible(entry.sourceIndex)
                    : this.host.rowModel.getDisplayIndexInWindow(entry.sourceIndex, 0, count) !==
                      undefined
            )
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
        this.host.assertCanMutate();
        const model = this.assertRowSelection();
        if (
            isAsyncRowModel(this.host.rowModel) &&
            this.host.rowSelection !== false &&
            this.host.rowSelection.mode === 'multiple'
        ) {
            if (this.getRowSelectionSummary().checked)
                this.commitSelection(model.prepareRows([]), 'ui');
            else this.selectAllRows('filtered', 'ui');
            return;
        }
        if (
            !(this.host.rowModel instanceof ClientSideRowModel) ||
            this.host.rowSelection === false ||
            this.host.rowSelection.mode !== 'multiple'
        )
            throw new Error('Header row select-all is unsupported');
        const rowModel = this.host.rowModel;
        const summary = this.getRowSelectionSummary();
        if (summary.disabled) return;
        if (this.host.hierarchy) {
            const hierarchy = this.host.hierarchy;
            const retained = model
                .getRowEntries()
                .filter((entry) => !hierarchy.isSourceEligible(entry.sourceIndex));
            const entries = summary.checked
                ? retained
                : this.host.withIdentityErrors('ui', () => {
                      const result: SelectedRowEntry[] = [...retained];
                      for (const sourceIndex of hierarchy.getEligibleSourceIndices()) {
                          const rowId = this.host.getIdentityModel().getRowId(sourceIndex);
                          if (rowId !== undefined) result.push({ rowId, sourceIndex });
                      }
                      return result;
                  });
            this.commitSelection(model.prepareRows(entries), 'ui');
            return;
        }
        const count = rowModel.getTotalRowCount();
        const retained = model
            .getRowEntries()
            .filter(
                (entry) =>
                    rowModel.getDisplayIndexInWindow(entry.sourceIndex, 0, count) === undefined,
            );
        const entries = summary.checked
            ? retained
            : this.host.withIdentityErrors('ui', () => {
                  const result: SelectedRowEntry[] = [...retained];
                  for (let rank = 0; rank < count; rank++) {
                      const sourceIndex = rowModel.getProcessedSourceIndex(rank)!;
                      const rowId = this.host.getIdentityModel().getRowId(sourceIndex);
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
        this.host.assertCanMutate();
        const model = this.assertRowSelection();
        this.host.assertVisibleColumn(colId);
        if (action !== 'replace' && action !== 'toggle' && action !== 'extend')
            throw new Error('Invalid row selection gesture');
        const pending = this.prepareSelectionSource('ui');
        const row = this.resolveSelectionRow({ displayIndex }, 'ui');
        if (!row) return false;
        const hierarchy = this.host.getHierarchyView();
        const focus = this.host.navigationCommands.normalizeSpanFocus(
            Object.freeze({
                kind: 'cell' as const,
                displayIndex,
                rowId: row.rowId,
                colId,
            }),
            this.host.getSpanProjection(),
        );
        if (!this.host.hooks.canFocus?.(focus)) return false;
        const identity = hierarchy?.getIdentity() ?? this.host.getIdentityModel();
        const anchor =
            this.host.rowAnchor?.dataEpoch === identity.getDataEpoch() ? this.host.rowAnchor : null;
        const anchorIndex = anchor
            ? this.host.withIdentityErrors('ui', () =>
                  hierarchy
                      ? hierarchy.getSourceDisplayIndex(anchor.sourceIndex)
                      : this.host.rowModel.getDisplayIndex(anchor.sourceIndex),
              )
            : undefined;
        let selection: Readonly<SelectionChange> | null;
        if (
            action === 'extend' &&
            this.host.rowSelection !== false &&
            this.host.rowSelection.mode === 'multiple' &&
            anchorIndex !== undefined
        ) {
            const entries = this.host.withIdentityErrors('ui', () => {
                const result: SelectedRowEntry[] = [];
                const first = Math.min(anchorIndex, displayIndex);
                const last = Math.max(anchorIndex, displayIndex);
                const include = (index: number): void => {
                    const sourceIndex = hierarchy
                        ? hierarchy.getSourceIndex(index)
                        : this.host.rowModel.getSourceIndex(index);
                    if (sourceIndex === undefined) return;
                    const data = this.host.rowModel.getSourceRow(sourceIndex);
                    const rowId =
                        data === undefined ? undefined : identity.getRowId(sourceIndex, data);
                    if (rowId !== undefined) result.push({ rowId, sourceIndex });
                };
                if (isAsyncRowModel(this.host.rowModel)) {
                    for (const sourceIndex of this.host.rowModel.getLoadedSourceIndices()) {
                        const index = this.host.rowModel.getDisplayIndex(sourceIndex);
                        if (index !== undefined && index >= first && index <= last) include(index);
                    }
                } else for (let index = first; index <= last; index++) include(index);
                return result;
            });
            selection = model.prepareRows(entries, undefined, pending?.selection);
        } else {
            selection = model.prepareRow(
                row,
                action === 'toggle' ? !model.isRowSelected(row.rowId) : true,
                action !== 'toggle',
                pending?.selection,
            );
        }
        const focusChange = this.host.focusModel.prepareFocus(focus);
        const previousState = this.host.getState();
        pending?.assertCanCommit();
        if (selection) model.assertCanCommit(selection);
        if (focusChange) this.host.focusModel.assertCanCommit(focusChange);
        if (pending) this.acceptInteractionSource(pending);
        if (selection) model.commitPrepared(selection);
        if (focusChange) this.host.focusModel.commitPrepared(focusChange);
        if (selection) this.retainSelectedIdentities();
        if (action !== 'extend' || anchorIndex === undefined)
            this.host.rowAnchor = Object.freeze({ ...row, dataEpoch: identity.getDataEpoch() });
        this.host.navigationCommands.stampFocusProjection(focus);
        const committedVersion =
            selection || focusChange ? ++this.host.transactionVersion : undefined;
        if (focusDom && this.host.hooks.focusDom) {
            this.host.eventDispatchDepth++;
            try {
                this.host.hooks.focusDom();
            } finally {
                this.host.eventDispatchDepth--;
            }
        }
        if (selection || focusChange) {
            this.host.hooks.scheduleRender();
            this.host.emitMutation({
                source: 'ui',
                change: null,
                columns: null,
                previousState,
                rowMutation: false,
                presentation: undefined,
                selection,
                focus: focusChange,
                committedVersion,
            });
        }
        return true;
    }

    setRowSelected(
        address: Readonly<RowAddress>,
        selected: boolean,
        source: GridEventSource = 'api',
    ): boolean {
        if (this.host.getPivotView()) return false;
        this.host.assertCanMutate();
        if (typeof selected !== 'boolean') throw new Error('Row selected flag must be boolean');
        const model = this.assertRowSelection();
        const pending = this.prepareSelectionSource(source);
        const row = this.resolveSelectionRow(address, source);
        if (!row) return false;
        this.commitSelection(
            model.prepareRow(row, selected, false, pending?.selection),
            source,
            pending,
        );
        return true;
    }

    toggleRowSelected(address: Readonly<RowAddress>, source: GridEventSource = 'ui'): boolean {
        this.host.assertCanMutate();
        const model = this.assertRowSelection();
        const pending = this.prepareSelectionSource(source);
        const row = this.resolveSelectionRow(address, source);
        if (!row) return false;
        const selected = pending
            ? pending.selection.selection.rowIds.includes(row.rowId)
            : model.isRowSelected(row.rowId);
        this.commitSelection(
            model.prepareRow(row, !selected, false, pending?.selection),
            source,
            pending,
        );
        return true;
    }

    isRowSelected(address: Readonly<RowAddress>): boolean {
        if (this.host.destroyed) throw new Error('Cannot use a destroyed grid');
        this.host.hooks.assertActive?.();
        assertRowAddress(address);
        if (!this.host.selectionModel) return false;
        const row = this.resolveSelectionRow(address, 'api');
        return row !== undefined && this.host.selectionModel.isRowSelected(row.rowId);
    }

    selectAllRows(
        scope: 'filtered' | 'page' | 'all' = 'filtered',
        source: GridEventSource = 'api',
    ): void {
        if (this.host.getPivotView()) throw new Error('Pivot result rows are not selectable');
        this.host.assertCanMutate();
        const selection = this.assertRowSelection();
        if (scope !== 'filtered' && scope !== 'page' && scope !== 'all')
            throw new Error('Invalid row select-all scope');
        if (isAsyncRowModel(this.host.rowModel)) {
            const rows = this.host.rowModel;
            const pending = this.prepareSelectionSource(source);
            const identity =
                this.host.getHierarchyView()?.getIdentity() ?? this.host.getIdentityModel();
            const entries = this.host.withIdentityErrors(source, () =>
                Array.from(rows.getLoadedSourceIndices()).flatMap((sourceIndex) => {
                    if (scope === 'page' && rows.getDisplayIndex(sourceIndex) === undefined)
                        return [];
                    const rowId = identity.getRowId(sourceIndex);
                    return rowId === undefined ? [] : [{ rowId, sourceIndex }];
                }),
            );
            this.commitSelection(
                selection.prepareRows(entries, undefined, pending?.selection),
                source,
                pending,
            );
            return;
        }
        if (!(this.host.rowModel instanceof ClientSideRowModel))
            throw new Error('Direct source row select-all is unsupported');
        const rowModel = this.host.rowModel;
        if (this.host.hierarchy) {
            const hierarchy = this.host.hierarchy;
            const entries = this.host.withIdentityErrors(source, () => {
                const result: SelectedRowEntry[] = [];
                const include = (sourceIndex: number | undefined): void => {
                    if (sourceIndex === undefined) return;
                    const rowId = this.host.getIdentityModel().getRowId(sourceIndex);
                    if (rowId !== undefined) result.push({ rowId, sourceIndex });
                };
                if (scope === 'filtered') {
                    for (const index of hierarchy.getEligibleSourceIndices()) include(index);
                } else {
                    const count =
                        scope === 'all'
                            ? rowModel.getSourceRowCount()
                            : hierarchy.getCounts().pageNodes;
                    for (let index = 0; index < count; index++)
                        include(scope === 'all' ? index : hierarchy.getSourceIndex(index));
                }
                return result;
            });
            this.commitSelection(selection.prepareRows(entries), source);
            return;
        }
        const count =
            scope === 'all'
                ? rowModel.getSourceRowCount()
                : scope === 'page'
                  ? rowModel.getDisplayedRowCount()
                  : rowModel.getTotalRowCount();
        const entries = this.host.withIdentityErrors(source, () => {
            const result: SelectedRowEntry[] = [];
            for (let index = 0; index < count; index++) {
                const sourceIndex =
                    scope === 'all'
                        ? index
                        : scope === 'page'
                          ? rowModel.getSourceIndex(index)!
                          : rowModel.getProcessedSourceIndex(index)!;
                const rowId = this.host.getIdentityModel().getRowId(sourceIndex);
                if (rowId !== undefined) result.push({ rowId, sourceIndex });
            }
            return result;
        });
        this.commitSelection(selection.prepareRows(entries), source);
    }

    clearRowSelection(source: GridEventSource = 'api'): void {
        if (this.host.getPivotView()) return;
        this.host.assertCanMutate();
        this.host.rowAnchor = null;
        if (!this.host.selectionModel) return;
        const pending = this.prepareSelectionSource(source);
        this.commitSelection(
            this.host.selectionModel.prepareRows([], undefined, pending?.selection),
            source,
            pending,
        );
    }

    canStartCellRange(
        hit: Readonly<{ displayIndex: number; colId: string }>,
        add: boolean,
    ): boolean {
        if (this.host.getPivotView())
            return (
                this.host.cellSelection !== false &&
                this.host.cellSelection.mode === 'range' &&
                this.host.getDisplayedPivotNode(hit.displayIndex) !== undefined &&
                this.host.columnModel.getVisualColumnById(hit.colId)?.isVisible === true &&
                (!add || this.canAddCellRange())
            );
        this.host.assertCanMutate();
        if (
            this.host.cellSelection === false ||
            this.host.cellSelection.mode !== 'range' ||
            !this.host.columnModel.hasColumn(hit.colId)
        )
            return false;
        if (add && !this.canAddCellRange()) return false;
        const end = this.resolveRangeEndpoint(
            { row: { displayIndex: hit.displayIndex }, colId: hit.colId },
            'ui',
        );
        return (
            end !== undefined &&
            (this.host.hooks.canFocus?.(this.rangeEndpointFocus(end, hit.colId)) ?? false)
        );
    }

    canAddCellRange(): boolean {
        return (
            this.host.cellSelection !== false &&
            this.host.cellSelection.mode === 'range' &&
            this.getActiveSelectionState().ranges.length < (this.host.cellSelection.maxRanges ?? 64)
        );
    }

    getCellGestureAnchor(
        fallback: Readonly<{ displayIndex: number; colId: string }>,
    ): Readonly<{ displayIndex: number; colId: string; rangeId?: string | null }> {
        const pivot = this.host.getPivotView();
        const result = this.host.selectionModel?.getResultSnapshot()?.ranges.at(-1);
        if (pivot && result) {
            const index = pivot.getDisplayIndex(result.anchor.row);
            if (index !== undefined)
                return {
                    displayIndex: index,
                    colId: result.anchor.column.colId,
                    rangeId: result.rangeId,
                };
        }
        const anchor = this.host.cellAnchor;
        const current = this.host.getFocusPosition();
        const index =
            anchor && anchor.dataEpoch === this.host.getIdentityModel().getDataEpoch()
                ? this.host.withIdentityErrors('ui', () => this.getRangeAnchorDisplayIndex(anchor))
                : !anchor && current?.kind === 'cell' && this.host.isFocusProjectionCurrent()
                  ? current.displayIndex
                  : undefined;
        const colId = anchor?.key.colId ?? (current?.kind === 'cell' ? current.colId : undefined);
        if (
            index === undefined ||
            !colId ||
            !this.host.columnModel.hasColumn(colId) ||
            !this.host.hooks.canFocus?.({ kind: 'cell', displayIndex: index, colId, rowId: null })
        )
            return fallback;
        return { displayIndex: index, colId, rangeId: anchor?.rangeId ?? null };
    }

    getCellGestureRowKey(displayIndex: number): string | undefined {
        if (this.host.getPivotView()) return this.host.getDisplayedPivotNode(displayIndex)?.nodeId;
        return this.host.withIdentityErrors('ui', () => {
            const hierarchy = this.host.getHierarchyView();
            if (hierarchy) {
                const node = hierarchy.getDisplayedRowNode(displayIndex);
                return node?.availability === 'loaded' ? node.nodeId : undefined;
            }
            const rows = this.host.rowModel;
            const sourceIndex = rows.getSourceIndex(displayIndex);
            const data = rows.getRow(displayIndex);
            const identity = this.host.getIdentityModel();
            if (sourceIndex === undefined || data === undefined || !identity.isSourceCurrent())
                return undefined;
            // Accepted IDs bypass a cache that may still describe the previous payload.
            if (!(rows instanceof ClientSideRowModel) && rows.getAcceptedRowId)
                return rows.getAcceptedRowId(sourceIndex);
            return identity.getRowId(sourceIndex, data) ?? `source:${sourceIndex}`;
        });
    }

    selectCellFromUi(
        displayIndex: number,
        colId: string,
        action: 'replace' | 'add' | 'extend',
        selectRow = false,
        ensureVisible = false,
        gestureStart?: Readonly<DisplayCellAddress>,
    ): boolean {
        if (this.host.getPivotView()) {
            const cell = this.host.pivotCellAt(displayIndex, colId);
            if (!cell) return false;
            const focus = this.host.getFocusPosition();
            const previous = this.host.selectionModel?.getResultSnapshot()?.ranges.at(-1);
            const anchor =
                gestureStart && 'displayIndex' in gestureStart.row
                    ? this.host.pivotCellAt(gestureStart.row.displayIndex!, gestureStart.colId)
                    : action === 'extend'
                      ? (previous?.anchor ?? (focus?.kind === 'pivotResult' ? focus.cell : cell))
                      : cell;
            return anchor
                ? this.host.setPivotCellRange(anchor, cell, action === 'add', 'ui')
                : false;
        }
        this.host.assertCanMutate();
        const model = this.assertCellSelection();
        if (action !== 'replace' && action !== 'add' && action !== 'extend')
            throw new Error('Invalid cell selection gesture');
        const pending = this.prepareSelectionSource('ui');
        const end = this.resolveRangeEndpoint({ row: { displayIndex }, colId }, 'ui');
        if (!end) return false;
        const hierarchy = this.host.getHierarchyView();
        const identity = hierarchy?.getIdentity() ?? this.host.getIdentityModel();
        const sourceIndex =
            end.key.kind === 'sourceIndex'
                ? end.key.sourceIndex
                : this.host.withIdentityErrors('ui', () =>
                      hierarchy
                          ? hierarchy.getSourceIndex(displayIndex)
                          : this.host.rowModel.getSourceIndex(displayIndex),
                  );
        const rowId =
            end.key.kind === 'id'
                ? end.key.rowId
                : sourceIndex === undefined
                  ? undefined
                  : this.host.withIdentityErrors('ui', () => identity.getRowId(sourceIndex));
        const focus = this.rangeEndpointFocus(end, colId);
        if (!this.host.hooks.canFocus?.(focus)) return false;
        const columns = this.getSelectableColumns();
        const extending =
            action === 'extend' &&
            this.host.cellSelection !== false &&
            this.host.cellSelection.mode === 'range';
        const adding =
            action === 'add' &&
            this.host.cellSelection !== false &&
            this.host.cellSelection.mode === 'range';
        let anchor = extending ? this.host.cellAnchor : null;
        let startIndex =
            anchor &&
            anchor.dataEpoch === identity.getDataEpoch() &&
            columns.includes(anchor.key.colId)
                ? this.host.withIdentityErrors('ui', () => this.getRangeAnchorDisplayIndex(anchor!))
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
                        : this.host.withIdentityErrors('ui', () =>
                              hierarchy
                                  ? hierarchy.getSourceIndex(start.displayIndex)
                                  : this.host.rowModel.getSourceIndex(start.displayIndex),
                          ),
                dataEpoch: identity.getDataEpoch(),
                rangeId: null,
            };
        }
        if (extending && !anchor) {
            const current = this.host.getFocusPosition();
            if (
                current?.kind === 'cell' &&
                columns.includes(current.colId) &&
                this.host.isFocusProjectionCurrent()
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
                                : this.host.withIdentityErrors('ui', () =>
                                      hierarchy
                                          ? hierarchy.getSourceIndex(start.displayIndex)
                                          : this.host.rowModel.getSourceIndex(start.displayIndex),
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
        let range: Readonly<CellRangeState>;
        try {
            range = this.createCellRange(
                Math.min(startIndex, displayIndex),
                Math.max(startIndex, displayIndex),
                columns.slice(Math.min(a, b), Math.max(a, b) + 1),
                startKey,
                end.key,
                'ui',
                adding,
            );
        } catch (error) {
            if (error instanceof CellEligibilityError) return false;
            throw error;
        }
        const previousRanges = pending?.selection.selection.ranges ?? model.getSnapshot().ranges;
        const activeIndex =
            extending && anchor?.rangeId
                ? previousRanges.findIndex((item) => item.rangeId === anchor.rangeId)
                : -1;
        const activeRange =
            activeIndex < 0 ? range : { ...range, rangeId: previousRanges[activeIndex].rangeId };
        const supplementIds = activeIndex < 0 ? undefined : anchor?.spanRangeIds;
        const supplements = supplementIds?.length ? new Set(supplementIds) : null;
        const retained = supplements
            ? previousRanges.filter((item) => !supplements.has(item.rangeId))
            : previousRanges;
        const expanded = this.expandSpanRange(activeRange, 'ui', retained);
        const ranges = adding
            ? [...retained, ...expanded]
            : activeIndex < 0
              ? expanded
              : retained.flatMap((item) =>
                    item.rangeId === activeRange.rangeId ? expanded : [item],
                );
        let entries = model.getRowEntries(pending?.selection);
        const rowGesture =
            selectRow &&
            this.host.rowSelection !== false &&
            !extending &&
            sourceIndex !== undefined &&
            rowId !== undefined;
        if (rowGesture) {
            const row = { rowId, sourceIndex };
            const toggle = action === 'add';
            if (toggle && model.isRowSelected(rowId))
                entries = entries.filter((entry) => entry.rowId !== rowId);
            else if (!toggle || this.host.rowSelection.mode === 'single') entries = [row];
            else entries = [...entries, row];
        }
        // All participants validate before any focus, selection or scroll effect.
        const selection = model.prepareSelection(
            entries,
            ranges,
            identity.getSelectionIdentity(),
            hierarchy ? this.selectionHierarchyContext(hierarchy) : null,
        );
        const focusChange = this.host.focusModel.prepareFocus(focus);
        const nextSerial = previousRanges.some((item) => item.rangeId === activeRange.rangeId)
            ? undefined
            : this.nextRangeSerial(previousRanges);
        const nextAnchor = Object.freeze({
            key: startKey,
            sourceIndex: anchor?.sourceIndex ?? sourceIndex,
            dataEpoch: identity.getDataEpoch(),
            rangeId: activeRange.rangeId,
            spanRangeIds:
                expanded.length > 1 ? expanded.slice(1).map((item) => item.rangeId) : undefined,
        });
        if (
            ensureVisible &&
            !this.host.requestVisibility({ colId, displayIndex, alignment: 'nearest' })
        )
            return false;
        const previousState = this.host.getState();
        pending?.assertCanCommit();
        if (selection) model.assertCanCommit(selection);
        if (focusChange) this.host.focusModel.assertCanCommit(focusChange);
        if (pending) this.acceptInteractionSource(pending);
        if (selection) model.commitPrepared(selection);
        if (focusChange) this.host.focusModel.commitPrepared(focusChange);
        if (selection) this.retainSelectedIdentities();
        if (nextSerial !== undefined) this.rangeSerial = nextSerial;
        this.host.cellAnchor = nextAnchor;
        if (rowGesture)
            this.host.rowAnchor = Object.freeze({
                rowId,
                sourceIndex,
                dataEpoch: identity.getDataEpoch(),
            });
        this.host.navigationCommands.stampFocusProjection(focus);
        const committedVersion =
            selection || focusChange ? ++this.host.transactionVersion : undefined;
        if (this.host.hooks.focusDom) this.host.runDomFocus(this.host.hooks.focusDom);
        if (selection || focusChange) {
            this.host.hooks.scheduleRender();
            this.host.emitMutation({
                source: 'ui',
                change: null,
                columns: null,
                previousState,
                rowMutation: false,
                presentation: undefined,
                selection,
                focus: focusChange,
                committedVersion,
            });
        }
        return true;
    }

    setCellRange(
        anchor: Readonly<DisplayCellAddress>,
        focus: Readonly<DisplayCellAddress>,
        add = false,
        source: GridEventSource = 'api',
    ): boolean {
        this.host.assertCanMutate();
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
        const view = this.host.getPivotView();
        if (view) {
            const columns = getReachableLeafIds(this.host.columnModel.getLayoutSnapshot());
            const first = this.host.pivotCellAt(0, columns[0]),
                last = this.host.pivotCellAt(view.getCounts().pageRows - 1, columns.at(-1)!);
            if (first && last) this.host.setPivotCellRange(first, last, false, source);
            return;
        }
        this.host.assertCanMutate();
        this.selectExtentCells(this.getSelectableColumns(), source);
    }

    selectColumnCells(colId: string, source: GridEventSource = 'ui'): void {
        const view = this.host.getPivotView();
        if (view) {
            const first = this.host.pivotCellAt(0, colId),
                last = this.host.pivotCellAt(view.getCounts().pageRows - 1, colId);
            if (first && last) this.host.setPivotCellRange(first, last, false, source);
            return;
        }
        this.host.assertCanMutate();
        this.host.assertVisibleColumn(colId);
        if (!this.host.columnModel.hasColumn(colId))
            throw new Error('Utility columns cannot belong to cell ranges');
        this.selectExtentCells([colId], source);
    }

    private selectExtentCells(columns: readonly string[], source: GridEventSource): void {
        this.host.assertCanMutate();
        const model = this.assertCellSelection();
        if (this.host.cellSelection !== false && this.host.cellSelection.mode !== 'range')
            throw new Error('Cell select-all requires range mode');
        const count = this.host.captureDisplayedRowCount();
        if (count === 0 || columns.length === 0) return;
        if (this.host.hierarchy) {
            const anchor = this.resolveRangeEndpoint(
                { row: { displayIndex: 0 }, colId: columns[0] },
                source,
            )!;
            const focus = this.resolveRangeEndpoint(
                { row: { displayIndex: count - 1 }, colId: columns.at(-1)! },
                source,
            )!;
            this.publishCellRange(
                model,
                this.createCellRange(0, count - 1, columns, anchor.key, focus.key, source, false),
                false,
                source,
            );
            return;
        }
        if (isAsyncRowModel(this.host.rowModel)) {
            const rows = this.host.rowModel;
            const indices = Array.from(rows.getLoadedSourceIndices())
                .flatMap((index) => {
                    const display = rows.getDisplayIndex(index);
                    return display === undefined ? [] : [display];
                })
                .sort((a, b) => a - b);
            if (!indices.length) return;
            const first = indices[0];
            const last = indices.at(-1)!;
            const identity = this.host.getIdentityModel();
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
        const identity = this.host.getIdentityModel();
        const startIndex =
            this.host.rowModel instanceof DirectRowModel
                ? 0
                : this.host.rowModel.getSourceIndex(0)!;
        const endIndex =
            this.host.rowModel instanceof DirectRowModel
                ? count - 1
                : this.host.rowModel.getSourceIndex(count - 1)!;
        const key = (index: number, colId: string): Readonly<CellKey> =>
            this.host.rowModel instanceof DirectRowModel
                ? {
                      kind: 'sourceIndex',
                      sourceIndex: index,
                      dataEpoch: identity.getDataEpoch(),
                      colId,
                  }
                : { kind: 'id', rowId: identity.getRowId(index)!, colId };
        const [anchor, focus] = this.host.withIdentityErrors(source, () => [
            key(startIndex, columns[0]),
            key(endIndex, columns.at(-1)!),
        ]);
        const range = this.createCellRange(0, count - 1, columns, anchor, focus, source, false);
        this.publishCellRange(model, range, false, source);
    }

    clearCellSelection(source: GridEventSource = 'api'): void {
        if (this.host.getPivotView()) {
            this.host.commitPivotInteraction({ version: 3, ranges: [] }, undefined, source);
            return;
        }
        this.host.assertCanMutate();
        this.host.cellAnchor = null;
        if (this.host.selectionModel) {
            const pending = this.prepareSelectionSource(source);
            this.commitSelection(
                this.host.selectionModel.prepareRanges([], pending?.selection),
                source,
                pending,
            );
        }
    }

    clearSelection(source: GridEventSource = 'api'): void {
        if (this.host.getPivotView()) {
            this.clearCellSelection(source);
            return;
        }
        this.host.assertCanMutate();
        this.host.cellAnchor = null;
        this.host.rowAnchor = null;
        if (this.host.selectionModel) {
            const pending = this.prepareSelectionSource(source);
            const change = pending
                ? this.host.selectionModel.prepareSelection(
                      [],
                      [],
                      pending.identity.getSelectionIdentity(),
                      this.selectionHierarchyContext(pending.hierarchy),
                  )
                : this.host.selectionModel.prepareSelection([], []);
            this.commitSelection(change, source, pending);
        }
    }

    private assertCellSelection(): SelectionModel {
        if (!this.host.selectionModel || this.host.cellSelection === false)
            throw new Error('Cell selection is disabled');
        return this.host.selectionModel;
    }

    getSelectableColumns(
        layout: Readonly<ColumnLayoutSnapshot<T>> = this.host.columnModel.getLayoutSnapshot(),
    ): readonly string[] {
        return [...layout.start.columns, ...layout.center.columns, ...layout.end.columns]
            .filter((column) => column.kind !== 'selection')
            .map((column) => column.colId);
    }

    private getRangeAnchorDisplayIndex(
        anchor: NonNullable<GridCommandPipeline<T>['cellAnchor']>,
    ): number | undefined {
        const hierarchy = this.host.getHierarchyView();
        if (anchor.key.kind === 'node') return hierarchy?.getNodeDisplayIndex(anchor.key.node.key);
        return anchor.sourceIndex === undefined
            ? undefined
            : hierarchy
              ? hierarchy.getSourceDisplayIndex(anchor.sourceIndex)
              : this.host.rowModel.getDisplayIndex(anchor.sourceIndex);
    }

    private rangeEndpointFocus(
        end: Readonly<{ displayIndex: number; key: Readonly<CellKey> }>,
        colId: string,
    ): Exclude<FocusPosition, null | { kind: 'header' }> {
        const hierarchy = this.host.getHierarchyView();
        if (hierarchy) {
            const row = this.host.navigationCommands.hierarchyFocusRow(hierarchy, end.displayIndex);
            if (!row) throw new Error('Cell range endpoint is unavailable');
            return this.host.navigationCommands.normalizeSpanFocus(
                Object.freeze({ kind: 'cell', ...row, colId }),
                this.host.getSpanProjection(),
            );
        }
        return this.host.navigationCommands.normalizeSpanFocus(
            Object.freeze({
                kind: 'cell',
                displayIndex: end.displayIndex,
                colId,
                rowId: end.key.kind === 'id' ? end.key.rowId : null,
            }),
            this.host.getSpanProjection(),
        );
    }

    private resolveRangeEndpoint(
        cell: Readonly<DisplayCellAddress>,
        source: GridEventSource,
        layout?: Readonly<ColumnLayoutSnapshot<T>>,
    ): { readonly displayIndex: number; readonly key: Readonly<CellKey> } | undefined {
        if (
            cell === null ||
            typeof cell !== 'object' ||
            Array.isArray(cell) ||
            Object.keys(cell).some((key) => key !== 'row' && key !== 'colId')
        )
            throw new Error('Cell address must contain only row and colId');
        if (layout) {
            if (!this.getSelectableColumns(layout).includes(cell.colId))
                throw new Error(`Unknown or hidden column "${cell.colId}"`);
        } else this.host.assertVisibleColumn(cell.colId);
        if (!this.host.columnModel.hasColumn(cell.colId))
            throw new Error('Selection utility columns cannot belong to cell ranges');
        if (!cell.row || typeof cell.row !== 'object' || Array.isArray(cell.row))
            throw new Error('Cell range requires a row address');
        const address = cell.row;
        const hierarchy = this.host.getHierarchyView();
        if ('kind' in address) {
            if (!hierarchy) throw new Error('Structural ranges require active hierarchy');
            if (
                address.kind !== 'node' ||
                Object.keys(address).some((key) => key !== 'kind' && key !== 'key')
            )
                throw new Error('Structural ranges require a node address');
            const displayIndex = this.host.runValueProcessing(() =>
                hierarchy.getNodeDisplayIndex(address.key),
            );
            if (displayIndex === undefined) return undefined;
            const key = hierarchy.getDisplayNodeKey(displayIndex)!;
            return {
                displayIndex,
                key: { kind: 'node', node: { kind: 'node', key }, colId: cell.colId },
            };
        }
        if (hierarchy) {
            assertRowAddress(address);
            const displayIndex =
                address.rowId === undefined
                    ? address.displayIndex
                    : this.host.withIdentityErrors(source, () => {
                          const index = hierarchy.getIdentity().getSourceIndexById(address.rowId);
                          return index === undefined
                              ? undefined
                              : hierarchy.getSourceDisplayIndex(index);
                      });
            const key =
                displayIndex === undefined ? undefined : hierarchy.getDisplayNodeKey(displayIndex);
            return key === undefined
                ? undefined
                : {
                      displayIndex: displayIndex!,
                      key: { kind: 'node', node: { kind: 'node', key }, colId: cell.colId },
                  };
        }
        const row = this.resolveSelectionRow(address, source);
        if (!row) return undefined;
        const displayIndex = this.host.withIdentityErrors(source, () =>
            this.host.rowModel.getDisplayIndex(row.sourceIndex),
        );
        if (displayIndex === undefined) return undefined;
        const key: CellKey =
            this.host.rowModel instanceof DirectRowModel
                ? {
                      kind: 'sourceIndex',
                      sourceIndex: row.sourceIndex,
                      dataEpoch: this.host.getIdentityModel().getDataEpoch(),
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
        spans: Readonly<SpanProjection> = this.host.getSpanProjection(),
        candidateLayout: Readonly<
            ColumnLayoutSnapshot<T>
        > = this.host.columnModel.getLayoutSnapshot(),
    ): Readonly<CellRangeState> {
        if (first === last && spans.revision) {
            for (const partition of ['start', 'center', 'end'] as const) {
                const layout = candidateLayout[partition];
                const intersections = spans.getIntersectingSpans(
                    first,
                    partition,
                    0,
                    layout.columns.length - 1,
                );
                for (const span of intersections) {
                    if (!span.colIds.some((id) => colIds.includes(id))) continue;
                    if (
                        this.host.cellSelection &&
                        this.host.cellSelection.mode === 'single' &&
                        colIds.length === 1
                    ) {
                        const colId = span.anchor.colId;
                        first = last = span.displayIndex;
                        const endpoint = this.resolveRangeEndpoint(
                            { row: { displayIndex: first }, colId },
                            source,
                            candidateLayout,
                        );
                        if (!endpoint) throw new Error('Span selection anchor is unavailable');
                        colIds = [colId];
                        anchor = endpoint.key;
                        focus = endpoint.key;
                    } else {
                        const selected = new Set([...colIds, ...span.colIds]);
                        colIds = this.getSelectableColumns(candidateLayout).filter((id) =>
                            selected.has(id),
                        );
                    }
                }
            }
        }
        if (this.host.hooks.assertCellRows)
            this.host.runValueProcessing(() => this.host.hooks.assertCellRows!(first, last));
        const identity = this.host.getIdentityModel();
        const previous = this.getSelectionState().ranges;
        const rangeId =
            !add && previous.length === 1
                ? previous[0].rangeId
                : `range-${this.nextRangeSerial(previous)}`;
        const hierarchy = this.host.getHierarchyView();
        if (hierarchy)
            return {
                rangeId,
                colIds,
                anchor,
                focus,
                rows: {
                    kind: 'hierarchy',
                    schemaKey: this.selectionHierarchyContext(hierarchy).schemaKey,
                },
            };
        if (this.host.rowModel instanceof DirectRowModel)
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
        const rowIds = this.host.withIdentityErrors(source, () => {
            const rows: SelectedRowEntry[] = [];
            const model = this.host.rowModel;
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
                const sourceIndex = this.host.rowModel.getSourceIndex(index)!;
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

    private expandSpanRange(
        range: Readonly<CellRangeState>,
        source: GridEventSource,
        reserved: readonly Readonly<CellRangeState>[],
        projection: Readonly<SpanProjection> = this.host.getSpanProjection(),
        layout: Readonly<ColumnLayoutSnapshot<T>> = this.host.columnModel.getLayoutSnapshot(),
    ): readonly Readonly<CellRangeState>[] {
        const spans = projection.spans;
        if (!spans.length || !this.host.cellSelection) return [range];
        const hierarchy = this.host.getHierarchyView();
        const identity = this.host.getIdentityModel();
        const rank = (key: Readonly<CellKey>): number | undefined => {
            if (key.kind === 'node') return hierarchy?.getNodeDisplayIndex(key.node.key);
            const sourceIndex =
                key.kind === 'sourceIndex'
                    ? key.sourceIndex
                    : identity.getSourceIndexById(key.rowId);
            return sourceIndex === undefined
                ? undefined
                : this.host.rowModel.getDisplayIndex(sourceIndex);
        };
        const a = rank(range.anchor);
        const b = rank(range.focus);
        if (a === undefined || b === undefined) return [range];
        if (this.host.cellSelection.mode === 'single') {
            return [
                {
                    ...this.createCellRange(
                        a,
                        a,
                        range.colIds,
                        range.anchor,
                        range.focus,
                        source,
                        true,
                        projection,
                        layout,
                    ),
                    rangeId: range.rangeId,
                },
            ];
        }
        const selected = new Set(range.colIds);
        const rows = new Map<string, { first: number; last: number; columns: Set<string> }>();
        // Visit bounded declarations, not every row in a potentially million-row range.
        for (const span of spans) {
            if (span.lastDisplayIndex < Math.min(a, b) || span.displayIndex > Math.max(a, b))
                continue;
            if (
                !span.colIds.some((id) => selected.has(id)) ||
                (span.colIds.every((id) => selected.has(id)) &&
                    span.displayIndex >= Math.min(a, b) &&
                    span.lastDisplayIndex <= Math.max(a, b))
            )
                continue;
            const key = `${span.displayIndex}:${span.lastDisplayIndex}`;
            let item = rows.get(key);
            if (!item)
                rows.set(
                    key,
                    (item = {
                        first: span.displayIndex,
                        last: span.lastDisplayIndex,
                        columns: new Set(),
                    }),
                );
            span.colIds.forEach((id) => item.columns.add(id));
        }
        const result = [range];
        if (!rows.size) return result;
        const selectable = this.getSelectableColumns(layout);
        const used = new Set([...reserved.map((item) => item.rangeId), range.rangeId]);
        for (const { first: displayIndex, last, columns } of rows.values()) {
            const colIds = selectable.filter((id) => columns.has(id));
            const anchor = this.resolveRangeEndpoint(
                { row: { displayIndex }, colId: colIds[0] },
                source,
                layout,
            );
            const focus = this.resolveRangeEndpoint(
                { row: { displayIndex: last }, colId: colIds.at(-1)! },
                source,
                layout,
            );
            if (!anchor || !focus) throw new Error('Span selection row is unavailable');
            const baseId = `${range.rangeId}:span:${displayIndex}`;
            let rangeId = baseId;
            for (let suffix = 1; used.has(rangeId); suffix++) rangeId = `${baseId}:${suffix}`;
            used.add(rangeId);
            result.push({
                ...this.createCellRange(
                    displayIndex,
                    last,
                    colIds,
                    anchor.key,
                    focus.key,
                    source,
                    true,
                    projection,
                    layout,
                ),
                rangeId,
            });
        }
        return result;
    }

    prepareSpanSelection(
        presentation: Readonly<{
            layout: Readonly<ColumnLayoutSnapshot<T>>;
            spans?: Readonly<Pick<PreparedSpanChange, 'projection'>>;
        }>,
        source: GridEventSource,
        base: Readonly<SelectionChange> | null = null,
        model: SelectionModel | null = this.host.selectionModel,
    ): Readonly<SelectionChange> | null {
        const projection = presentation.spans?.projection;
        if (!model || !projection?.spans.length) return base;
        const previous = base?.selection.ranges ?? model.getSnapshot().ranges;
        const ranges: Readonly<CellRangeState>[] = [];
        const extras: Readonly<CellRangeState>[] = [];
        const key = (range: Readonly<CellRangeState>): string =>
            JSON.stringify([range.rows, range.colIds]);
        const members = new Set(previous.map(key));
        for (const range of previous) {
            const expanded = this.expandSpanRange(
                range,
                source,
                [...previous, ...extras],
                projection,
                presentation.layout,
            );
            ranges.push(expanded[0]);
            for (const extra of expanded.slice(1)) {
                const membership = key(extra);
                if (members.has(membership)) continue;
                members.add(membership);
                extras.push(extra);
            }
        }
        return model.prepareRanges([...ranges, ...extras], base ?? undefined) ?? base;
    }

    private publishCellRange(
        model: SelectionModel,
        range: Readonly<CellRangeState>,
        add: boolean,
        source: GridEventSource,
    ): void {
        const pending = this.prepareSelectionSource(source);
        const previous = pending?.selection.selection ?? model.getSnapshot();
        const expanded = this.expandSpanRange(range, source, previous.ranges);
        const ranges = add ? [...previous.ranges, ...expanded] : expanded;
        const hierarchy = this.host.getHierarchyView();
        const change = pending
            ? model.prepareRanges(ranges, pending.selection)
            : hierarchy
              ? model.prepareSelection(
                    model.getRowEntries(),
                    ranges,
                    hierarchy.getIdentity().getSelectionIdentity(),
                    this.selectionHierarchyContext(hierarchy),
                )
              : model.prepareRanges(ranges);
        if (!change) return;
        // Reserve creation identity before event callbacks, including failing listeners.
        if (!change.previousSelection.ranges.some((item) => item.rangeId === range.rangeId))
            this.rangeSerial = this.nextRangeSerial(change.previousSelection.ranges);
        this.commitSelection(change, source, pending);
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
        if (!this.host.selectionModel || this.host.rowSelection === false)
            throw new Error('Row selection is disabled');
        return this.host.selectionModel;
    }

    private resolveSelectionRow(
        address: Readonly<RowAddress>,
        source: GridEventSource,
    ): SelectedRowEntry | undefined {
        assertRowAddress(address);
        const hierarchy = this.host.getHierarchyView();
        return this.host.withIdentityErrors(source, () => {
            const identity = hierarchy?.getIdentity() ?? this.host.getIdentityModel();
            const sourceIndex =
                address.rowId !== undefined
                    ? identity.getSourceIndexById(address.rowId)
                    : hierarchy
                      ? hierarchy.getSourceIndex(address.displayIndex)
                      : this.host.rowModel.getSourceIndex(address.displayIndex);
            if (sourceIndex === undefined) return undefined;
            const data = this.host.rowModel.getSourceRow(sourceIndex);
            if (data === undefined) return undefined;
            const rowId = identity.getRowId(sourceIndex, data);
            return rowId === undefined ? undefined : { rowId, sourceIndex };
        });
    }

    commitSelection(
        change: Readonly<SelectionChange> | null,
        source: GridEventSource,
        pending: Readonly<PreparedSelectionSource<T>> | null = null,
    ): void {
        change ??= pending?.selection ?? null;
        if (!change) return;
        const previousState = this.host.getState();
        pending?.assertCanCommit();
        this.host.selectionModel!.assertCanCommit(change);
        if (pending) this.acceptInteractionSource(pending);
        this.host.selectionModel!.commitPrepared(change);
        if (pending?.focus) this.host.navigationCommands.commitReconciledFocus(pending.focus);
        if (change.selection.ranges !== change.previousSelection.ranges)
            this.host.cellAnchor = null;
        this.retainSelectedIdentities();
        if (change.selection === change.previousSelection && !pending?.focus) return;
        this.host.hooks.scheduleRender();
        this.host.emitMutation({
            source,
            change: null,
            columns: null,
            previousState,
            rowMutation: false,
            presentation: undefined,
            selection: change,
            focus: pending?.focus,
        });
    }

    private prepareSelectionSource(
        source: GridEventSource,
    ): Readonly<PreparedSelectionSource<T>> | null {
        if (!this.host.selectionModel) return null;
        const pending = this.prepareInteractionSource(source);
        if (!pending) return null;
        if (!pending.model || !pending.selection)
            throw new Error('Pending source identity requires a prepared selection participant');
        return Object.freeze({ ...pending, model: pending.model, selection: pending.selection });
    }

    prepareInteractionSource(
        source: GridEventSource,
        layout = this.host.columnModel.getLayoutSnapshot(),
    ): Readonly<PreparedInteractionSource<T>> | null {
        const hierarchy = this.host.getHierarchyView();
        if (!(hierarchy instanceof RemoteHierarchyView)) return null;
        const identity = hierarchy.getIdentity();
        const previousIdentity = this.host.getIdentityModel();
        if (identity === previousIdentity) return null;
        const rows = hierarchy.getSourceModel();
        const revision = rows.getChangeVersion();
        const prepared = this.prepareHierarchySelection(hierarchy, layout, source);
        const focus = this.host.navigationCommands.prepareHierarchyFocusReconcile(
            hierarchy,
            layout,
        );
        return Object.freeze({
            hierarchy,
            identity,
            model: prepared.model,
            selection: prepared.change,
            focus,
            assertCanCommit: (): void => {
                if (
                    this.host.rowModel !== rows ||
                    rows.getChangeVersion() !== revision ||
                    this.host.identityModel !== previousIdentity
                )
                    throw new Error('Selection source candidate is stale');
                hierarchy.getCounts();
                if (focus) this.host.focusModel.assertCanCommit(focus);
            },
        });
    }

    acceptInteractionSource(pending: Readonly<PreparedInteractionSource<T>>): void {
        this.host.commitIdentity(pending.identity);
        this.host.hierarchy = pending.hierarchy;
        this.host.selectionModel = pending.model;
        this.host.acceptRemoteHierarchyOwner();
        this.host.clearRemoteReadView();
        this.host.cellAnchor = null;
    }

    retainSelectedIdentities(): void {
        if (!this.host.selectionModel) return;
        const identity = this.host.getIdentityModel();
        const entries = this.host.selectionModel.getRowEntries();
        function* sourceIndices(): Generator<number> {
            for (const entry of entries) yield entry.sourceIndex;
        }
        identity.retainSourceIndices(sourceIndices());
    }

    prepareSelectionReconcile(
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
        source: GridEventSource,
        view?: Readonly<ClientDisplayView>,
        page?: Readonly<{ windowStart: number; windowLength: number }>,
        disableHierarchy = false,
        presentation?: Readonly<PreparedPresentation<T>>,
    ): Readonly<SelectionChange> | null {
        const selection = this.host.selectionModel;
        if (!selection) return null;
        return this.host.withIdentityErrors(source, () => {
            const replacement = identity !== this.host.identityModel;
            const change = prepareSelectionReconciliation({
                model: selection,
                rows,
                identity,
                replacement,
                retainIdentity: replacement ? this.host.canRetainIdentity(identity) : true,
                rowSelection: this.host.rowSelection,
                view,
                page,
                disableHierarchy,
                getReconciledRanges: () => this.reconcileRanges(rows, identity),
            });
            return presentation?.fullWidth
                ? this.prepareContentSelection(change, presentation, identity)
                : change;
        });
    }

    reconcileRanges(
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
    ): SelectionState['ranges'] {
        if (!identity.isStable() && !isAsyncRowModel(rows))
            return this.host.canRetainIdentity(identity) ? this.getSelectionState().ranges : [];
        return reconcileIdentityRanges(rows, identity, this.getSelectionState().ranges);
    }
}
