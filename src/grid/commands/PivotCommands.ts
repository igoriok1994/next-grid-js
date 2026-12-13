import type { CommandTransactions } from './CommandTransactions';
import type { GridGroupingFeature } from '../modules/GridFeatures';
import type { PinnedRowCommands } from './PinnedRowCommands';
import type { CellSpanCommands } from './CellSpanCommands';
import type { GridCommandPipeline, HierarchySourceCommit } from '../GridCommandPipeline';
import { normalizeFocusOptions } from './GridCommandSupport.ts';
import { type ClientDataResult } from '../../data/client/ClientDataPipeline.ts';
import { type PreparedColumnTransaction } from '../../model/ColumnModel.ts';
import { type PreparedSpanChange } from './GridSpanCommands.ts';
import { ClientSideRowModel, type ClientDisplayView } from '../../model/RowModel.ts';
import type { OwnedRowModel } from '../../model/RowModel.ts';
import { RowIdentityModel } from '../../model/RowIdentityModel.ts';
import { resolveNearestLeaf, getReachableLeafIds } from '../../model/GridNavigation.ts';
import type {
    GridEventSource,
    LegacyGridState,
    ColumnState,
    CellKey,
    FocusPosition,
    FocusOptions,
    SelectionState,
} from '../../types.ts';
import { normalizeResultSelectionState } from '../GridStateV5.ts';
import type { GridPivotCommands } from './GridPivotCommands';
import { normalizePivotExpansion } from '../GridPivotState.ts';
import type {
    PivotOptions,
    PivotState,
    PivotResultNode,
    PivotCounts,
    PivotResultRowAddress,
    PivotResultCellAddress,
    PivotExpansionState,
    SelectionStateV3,
    SuspendedGridViewState,
    SourceViewFocusPosition,
} from '../../types';
import type { NavigationTarget } from '../../model/GridNavigation';
import type { PivotResultView } from '../../data/pivot/PivotResultView';
import { RowHeightIndex } from '../../model/RowHeightIndex.ts';
import { splitGridStateInput } from '../GridStateModel.ts';
import { UndoRedoModel } from '../../model/UndoRedoModel.ts';
import { prepareRowHistory } from '../../data/client/RowHistory.ts';
import type { HistoryOptions, HistoryChangedEvent } from '../../types.ts';
import { HierarchyStateModel } from '../../data/hierarchy/HierarchyStateModel.ts';
import type { ClientHierarchy } from '../../data/hierarchy/ClientHierarchy';
import { isClientHierarchy } from '../../data/hierarchy/ClientHierarchyKind.ts';
import { prepareHierarchyRestore } from '../../data/hierarchy/HierarchyNormalization.ts';
import { type PreparedGridHierarchy } from './GridHierarchyCommands.ts';
import type { GridPresentationCandidate, PreparedPresentation } from '../GridCommandContext';
import { isRemoteRowModel } from '../../model/AsyncRowModel.ts';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by PivotCommands; the pipeline remains their owner. */
export interface PivotCommandsHost<T extends object> {
    /** The grouping module, or `missingGroupingModule` without it. */
    requireGrouping(): GridGroupingFeature;
    readonly assertCanMutate: Pipeline<T>['assertCanMutate'];
    cellAnchor: Pipeline<T>['cellAnchor'];
    readonly cellSelection: Pipeline<T>['cellSelection'];
    readonly columnCommands: Pipeline<T>['columnCommands'];
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly commitIdentity: Pipeline<T>['commitIdentity'];
    readonly createClientView: Pipeline<T>['createClientView'];
    readonly finishMutation: CommandTransactions<T>['finishMutation'];
    readonly focusModel: Pipeline<T>['focusModel'];
    readonly getActiveSelectionState: Pipeline<T>['getActiveSelectionState'];
    readonly getFocusPosition: Pipeline<T>['getFocusPosition'];
    readonly getIdentityModel: Pipeline<T>['getIdentityModel'];
    readonly getPivotRequestState: Pipeline<T>['getPivotRequestState'];
    readonly getSelectionState: Pipeline<T>['getSelectionState'];
    readonly getState: Pipeline<T>['getState'];
    hierarchy: Pipeline<T>['hierarchy'];
    readonly hierarchyAdapters: Pipeline<T>['hierarchyAdapters'];
    hierarchyRuntime: Pipeline<T>['hierarchyRuntime'];
    hierarchyState: Pipeline<T>['hierarchyState'];
    historyModel: Pipeline<T>['historyModel'];
    readonly historyOptions: Pipeline<T>['historyOptions'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly identityConfig: Pipeline<T>['identityConfig'];
    readonly initialDetails: Pipeline<T>['initialDetails'];
    readonly navigationCommands: Pipeline<T>['navigationCommands'];
    readonly pendingPins: Pipeline<T>['pendingPins'];
    readonly pinnedHierarchyOptions: PinnedRowCommands<T>['pinnedHierarchyOptions'];
    readonly pinnedRowsController: Pipeline<T>['pinnedRowsController'];
    readonly pinRowHeight: Pipeline<T>['pinRowHeight'];
    readonly preparePinnedRowsPresentation: PinnedRowCommands<T>['preparePinnedRowsPresentation'];
    readonly preparePresentation: CommandTransactions<T>['preparePresentation'];
    readonly prepareSpanChange: CellSpanCommands<T>['prepareSpanChange'];
    processingVersion: Pipeline<T>['processingVersion'];
    readonly remoteSpanScope: Pipeline<T>['remoteSpanScope'];
    readonly replaceRowModel: Pipeline<T>['replaceRowModel'];
    readonly rowHeights: Pipeline<T>['rowHeights'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly rowSelection: Pipeline<T>['rowSelection'];
    readonly runDatasourceCallback: Pipeline<T>['runDatasourceCallback'];
    readonly runDomFocus: Pipeline<T>['runDomFocus'];
    readonly runValueProcessing: Pipeline<T>['runValueProcessing'];
    readonly selectCellFromUi: Pipeline<T>['selectCellFromUi'];
    readonly selectionCommands: Pipeline<T>['selectionCommands'];
    readonly selectionModel: Pipeline<T>['selectionModel'];
    readonly serverPivotCommands: NonNullable<Pipeline<T>['serverPivotCommands']>;
    readonly setFocusedHeader: Pipeline<T>['setFocusedHeader'];
    readonly setFocusedRegionCell: Pipeline<T>['setFocusedRegionCell'];
    readonly spanCommands: Pipeline<T>['spanCommands'];
    readonly stateModel: Pipeline<T>['stateModel'];
    readonly transactionVersion: Pipeline<T>['transactionVersion'];
    readonly valueService: Pipeline<T>['valueService'];
    readonly withIdentityErrors: Pipeline<T>['withIdentityErrors'];
}

/** Client pivot transitions, pivot result interaction and pivot presentation. Pivot schema and runtime state stay with GridPivotCommands. */
export class PivotCommands<T extends object> {
    private readonly host: PivotCommandsHost<T>;
    private readonly pivotCommands: GridPivotCommands<T>;

    constructor(host: PivotCommandsHost<T>, pivotCommands: GridPivotCommands<T>) {
        this.host = host;
        this.pivotCommands = pivotCommands;
    }

    getPivotView(): PivotResultView | null {
        return this.pivotCommands.getView();
    }

    completePivotPresentation(): void {
        this.pivotCommands.completePresentation();
    }

    getPivotState(): Readonly<PivotState> {
        return this.pivotCommands.getState();
    }

    getDisplayedPivotNode(index: number): Readonly<PivotResultNode> | undefined {
        return this.getPivotView()?.getDisplayedRowNode(index);
    }

    getPivotCounts(): Readonly<PivotCounts> | null {
        return this.getPivotView()?.getClientCounts() ?? null;
    }

    preparePivotRowGeometry(view: PivotResultView, revision = 0): RowHeightIndex | null {
        const heights = this.host.rowHeights;
        if (!heights?.getHeight || view.isRemote()) return null;
        let geometry = new RowHeightIndex(
            view.getCounts().pageRows,
            this.host.pinRowHeight,
            heights.minHeight,
            heights.maxHeight,
            null,
            revision,
        );
        for (let index = 0; index < geometry.dataCount; index++) {
            const node = view.getDisplayedRowNode(index)!;
            const height = this.host.runValueProcessing(() =>
                heights.getHeight!({ kind: 'synthetic', address: node.address, node }),
            );
            if (height !== undefined) geometry = geometry.withHeight(index, height);
        }
        return geometry;
    }

    setPivotColumnLimit(limit: number): boolean {
        this.host.assertCanMutate(true);
        return this.pivotCommands.setColumnLimit(limit);
    }

    pivotCellAt(index: number, colId: string): Readonly<PivotResultCellAddress> | undefined {
        const view = this.getPivotView();
        const row = view?.getRowAddress(index);
        return row && this.host.columnModel.getVisualColumnById(colId)?.isVisible
            ? Object.freeze({
                  row,
                  column: Object.freeze({
                      kind: 'pivotColumn',
                      schemaKey: view!.kernel.schema.schemaKey,
                      colId,
                  }),
              })
            : undefined;
    }

    setFocusedPivotCell(
        cell: Readonly<PivotResultCellAddress> | null,
        options: Readonly<FocusOptions> = {},
        source: GridEventSource = 'api',
    ): boolean {
        this.host.assertCanMutate();
        const view = this.getPivotView();
        if (!view) return false;
        if (
            cell &&
            (cell.column.schemaKey !== view.kernel.schema.schemaKey ||
                cell.column.kind !== 'pivotColumn' ||
                view.getDisplayIndex(cell.row) === undefined ||
                !this.host.columnModel.getVisualColumnById(cell.column.colId)?.isVisible)
        )
            return false;
        return this.host.navigationCommands.commitFocus(
            cell ? { kind: 'pivotResult', cell } : null,
            normalizeFocusOptions(options),
            source,
        );
    }

    setPivotCellRange(
        anchor: Readonly<PivotResultCellAddress>,
        focus: Readonly<PivotResultCellAddress>,
        add = false,
        source: GridEventSource = 'api',
    ): boolean {
        this.host.assertCanMutate();
        if (this.host.cellSelection === false) throw new Error('Cell selection is disabled');
        const view = this.getPivotView();
        if (
            !view ||
            anchor.column.schemaKey !== view.kernel.schema.schemaKey ||
            focus.column.schemaKey !== view.kernel.schema.schemaKey
        )
            return false;
        const first = view.getDisplayIndex(anchor.row),
            last = view.getDisplayIndex(focus.row);
        const columns = getReachableLeafIds(this.host.columnModel.getLayoutSnapshot());
        const a = columns.indexOf(anchor.column.colId),
            b = columns.indexOf(focus.column.colId);
        if (first === undefined || last === undefined || a < 0 || b < 0) return false;
        const rows: Readonly<PivotResultRowAddress>[] = [];
        for (let rank = Math.min(first, last); rank <= Math.max(first, last); rank++) {
            const row = view.getRowAddress(rank);
            if (!row) return false;
            rows.push(row);
        }
        const cols = columns.slice(Math.min(a, b), Math.max(a, b) + 1).map((colId) =>
            Object.freeze({
                kind: 'pivotColumn' as const,
                schemaKey: view.kernel.schema.schemaKey,
                colId,
            }),
        );
        const current = this.host.getActiveSelectionState();
        const ranges = add && current.version === 3 ? current.ranges : [];
        const serial = this.host.selectionCommands.rangeSerial + 1;
        const state: Readonly<SelectionStateV3> = {
            version: 3,
            ranges: [...ranges, { rangeId: `pivot:${serial}`, rows, columns: cols, anchor, focus }],
        };
        const accepted = this.commitPivotInteraction(
            state,
            { kind: 'pivotResult', cell: focus },
            source,
        );
        if (accepted) this.host.selectionCommands.rangeSerial = serial;
        return accepted;
    }

    commitPivotInteraction(
        selection: Readonly<SelectionStateV3>,
        focus: Readonly<FocusPosition> | undefined,
        source: GridEventSource,
    ): boolean {
        const model = this.host.selectionModel;
        if (!model) throw new Error('Cell selection is disabled');
        const next = model.prepareResultSelection(selection);
        const nextFocus = focus === undefined ? null : this.host.focusModel.prepareFocus(focus);
        if (!next && !nextFocus) return false;
        if (next) model.assertResultCanCommit(next);
        if (nextFocus) this.host.focusModel.assertCanCommit(nextFocus);
        const previousState = this.host.getState();
        if (next) model.commitResultSelection(next);
        if (nextFocus) {
            this.host.focusModel.commitPrepared(nextFocus);
            this.host.navigationCommands.stampFocusProjection(nextFocus.focus);
        }
        if (source === 'ui' && this.host.hooks.focusDom)
            this.host.runDomFocus(this.host.hooks.focusDom);
        this.host.finishMutation({
            source,
            previousState,
            state: this.host.stateModel.getCommittedState(),
            rowMutation: false,
            resultSelection: next,
            focus: nextFocus,
        });
        return true;
    }

    applyPivotSelectionState(state: Readonly<SelectionStateV3>): void {
        this.host.assertCanMutate();
        const view = this.getPivotView();
        if (!view) throw new Error('Result selection requires an enabled pivot');
        const normalized = normalizeResultSelectionState(state, true);
        const columns = getReachableLeafIds(this.host.columnModel.getLayoutSnapshot());
        for (const range of normalized.ranges)
            if (
                range.rows.some((row) => view.getDisplayIndex(row) === undefined) ||
                range.columns.some(
                    (column) =>
                        column.schemaKey !== view.kernel.schema.schemaKey ||
                        !columns.includes(column.colId),
                )
            )
                throw new Error('Result selection contains an unavailable row or column');
        this.commitPivotInteraction(normalized, undefined, 'api');
    }

    navigatePivot(
        target: Readonly<NavigationTarget>,
        extend: boolean,
        ensureVisible = true,
    ): boolean {
        const options = { focusDom: false, ensureVisible };
        if (target?.kind === 'header')
            return this.host.setFocusedHeader(target.colId, options, 'ui');
        if (target?.kind === 'region')
            return (
                !extend && this.host.setFocusedRegionCell(target.row, target.colId, options, 'ui')
            );
        if (!target) return this.setFocusedPivotCell(null, options, 'ui');
        const cell = this.pivotCellAt(target.displayIndex, target.colId);
        return cell
            ? extend
                ? this.host.selectCellFromUi(target.displayIndex, target.colId, 'extend')
                : this.setFocusedPivotCell(cell, options, 'ui')
            : false;
    }

    setPivotGroupExpanded(
        row: Readonly<PivotResultRowAddress>,
        expanded: boolean,
        source: GridEventSource = 'api',
    ): boolean {
        this.host.assertCanMutate();
        const view = this.getPivotView(),
            node = view?.getNode(row);
        if (
            !view ||
            !node ||
            node.address.key.totalKind !== 'none' ||
            (!node.childCount.count && node.childCount.kind !== 'estimated') ||
            node.expanded === expanded
        )
            return false;
        const overrides = [
            ...view.expansion.overrides.filter(
                (item) => JSON.stringify(item.groupPath) !== JSON.stringify(row.key.groupPath),
            ),
            { groupPath: row.key.groupPath, expanded },
        ];
        if (view.isRemote() && this.host.getPivotRequestState().status !== 'idle')
            this.host.serverPivotCommands.cancelServerPivot();
        return this.commitPivotCommand(
            view.kernel.config,
            source,
            undefined,
            undefined,
            undefined,
            { ...view.expansion, overrides },
        );
    }

    setPivot(options: false | Readonly<PivotOptions>): void {
        this.host.assertCanMutate();
        if (isRemoteRowModel(this.host.rowModel) && this.host.rowModel.kind === 'serverSide') {
            if (options === false && !this.getPivotView())
                this.host.serverPivotCommands.cancelServerPivot();
            else this.host.serverPivotCommands.requestServerPivot(options, 'setPivot', 'api');
            return;
        }
        if (!(this.host.rowModel instanceof ClientSideRowModel))
            throw new Error('Pivot requires client source rows');
        if (options !== false && this.host.hierarchyRuntime?.mode === 'tree')
            throw new Error('Pivot is incompatible with treeData');
        if (options === false && !this.getPivotView()) return;
        this.commitPivotCommand(options, 'api');
    }

    captureSuspendedSource(): Readonly<SuspendedGridViewState> {
        const focus = this.host.getFocusPosition();
        let saved: Readonly<SourceViewFocusPosition> = null;
        if (focus?.kind === 'header' || focus?.kind === 'fullWidth') saved = focus;
        else if (focus?.kind === 'cell') {
            const sourceIndex =
                this.host.hierarchy?.getSourceIndex(focus.displayIndex) ??
                this.host.rowModel.getSourceIndex(focus.displayIndex);
            const row =
                focus.node ??
                (focus.rowId !== null
                    ? { rowId: focus.rowId }
                    : sourceIndex === undefined
                      ? undefined
                      : {
                            kind: 'source' as const,
                            sourceIndex,
                            dataEpoch: this.host.getIdentityModel().getDataEpoch(),
                        });
            if (row) saved = Object.freeze({ kind: 'cell', row, colId: focus.colId });
        }
        return Object.freeze({
            columns: this.host.columnModel.getColumnState(),
            selection: this.host.getSelectionState(),
            sort: this.host.stateModel.getCommittedState().sort,
            focus: saved,
        });
    }

    commitPivotCommand(
        options: false | Readonly<PivotOptions>,
        source: GridEventSource,
        processingPatch?: Readonly<import('../../types').LegacyGridStatePatch>,
        mutation?: Readonly<HierarchySourceCommit<T>>,
        restoreColumns?: Readonly<ColumnState>,
        expansion?: Readonly<PivotExpansionState>,
        restore?: ReturnType<typeof splitGridStateInput>,
        initializing = false,
    ): boolean {
        const rows = mutation?.candidate.rowModel ?? this.host.rowModel;
        if (isRemoteRowModel(rows) && rows.getPivotStore()) {
            if (mutation || options === false)
                throw new Error('Server pivot requires a staged generation for this command');
            return this.host.serverPivotCommands.commitServerPivot({
                source,
                options: rows.getPivotStore()!.getConfig(),
                processing: {
                    ...this.host.stateModel.getCommittedState(),
                    ...processingPatch,
                    version: 1,
                },
                expansion: normalizePivotExpansion(expansion ?? this.getPivotView()?.expansion),
                restore,
            });
        }
        if (!(rows instanceof ClientSideRowModel))
            throw new Error('Pivot requires client source rows');
        const identity = mutation?.candidate.identity ?? this.host.getIdentityModel();
        const previousState = this.host.getState();
        const previousView = this.getPivotView();
        const suspended = this.pivotCommands.getSuspended();
        const baseVersion = this.host.transactionVersion;
        const baseRows = this.host.rowModel;
        const current = this.host.stateModel.getCommittedState();
        const requested = {
            ...current,
            ...processingPatch,
            version: 1 as const,
            sort:
                options === false
                    ? (suspended?.sort ?? current.sort)
                    : restore
                      ? (processingPatch?.sort ?? current.sort)
                      : previousView
                        ? (processingPatch?.sort ?? current.sort)
                        : [],
        };
        let change = this.host.stateModel.preparePatch(requested, (id) =>
            restore
                ? true
                : options === false
                  ? this.host.columnModel.hasColumn(id)
                  : previousView?.kernel.schema.columns.some((column) => column.colId === id) ===
                    true,
        );
        let transition: ReturnType<GridPivotCommands<T>['prepare']> | undefined;
        let hierarchyCommand: Readonly<PreparedGridHierarchy<T>> | undefined;
        let sourceRuntime = this.host.hierarchyRuntime;
        let sourceHierarchyState = this.host.hierarchyState;
        let accepted = false;
        try {
            if (restore?.hierarchy !== undefined) {
                if (restore.hierarchy.mode === 'flat') {
                    sourceRuntime = undefined;
                    sourceHierarchyState = null;
                } else {
                    const restored = this.host.runValueProcessing(() =>
                        prepareHierarchyRestore(
                            restore.hierarchy!,
                            {
                                columns: this.host.columnModel,
                                identity: this.host.identityConfig,
                                rowMode: 'client',
                                runtime: sourceRuntime,
                                getBranchStatus: () => 'present',
                            },
                            this.host.hierarchyAdapters,
                        ),
                    );
                    if (options !== false && restored.runtime.mode === 'tree')
                        throw new Error('Pivot is incompatible with treeData');
                    sourceRuntime = restored.runtime;
                    sourceHierarchyState = new HierarchyStateModel(restored.state);
                }
            }
            let retainedSuspended = restore?.suspended;
            if (retainedSuspended === undefined && mutation && suspended) {
                const selection = this.prunePivotSourceSelection(
                    suspended.selection,
                    rows,
                    identity,
                );
                let focus = suspended.focus;
                if (focus?.kind === 'cell' || focus?.kind === 'fullWidth') {
                    const row = focus.row;
                    const present =
                        'rowId' in row
                            ? typeof row.rowId === 'string' &&
                              identity.getSourceIndexById(row.rowId) !== undefined
                            : row.kind === 'source'
                              ? row.dataEpoch === identity.getDataEpoch() &&
                                row.sourceIndex < rows.getSourceRowCount()
                              : row.key.kind !== 'data' ||
                                (row.key.dataIdentity.kind === 'stable'
                                    ? identity.getSourceIndexById(row.key.dataIdentity.rowId) !==
                                      undefined
                                    : row.key.dataIdentity.dataEpoch === identity.getDataEpoch() &&
                                      row.key.dataIdentity.sourceIndex < rows.getSourceRowCount());
                    if (!present) focus = null;
                }
                retainedSuspended =
                    JSON.stringify(selection) === JSON.stringify(suspended.selection) &&
                    focus === suspended.focus
                        ? suspended
                        : Object.freeze({ ...suspended, selection, focus });
            }
            const sourceColumns =
                restore?.hierarchy === undefined
                    ? undefined
                    : this.host.columnModel.preparePivotSourceColumns(
                          sourceRuntime?.autoColumn ?? null,
                          options === false ? restoreColumns : restore?.suspended?.columns,
                      );
            transition = this.host.runValueProcessing(() =>
                this.pivotCommands.prepare({
                    options,
                    rows,
                    dataEpoch: identity.getDataEpoch(),
                    columns: this.host.columnModel,
                    values: this.host.valueService,
                    processing: change?.state ?? requested,
                    captureSource: () => this.captureSuspendedSource(),
                    captureLayout: (count) => this.host.columnCommands.captureColumnContext(count),
                    rowHeight: this.host.pinRowHeight,
                    runCallback: <R>(work: () => R): R => this.host.runDatasourceCallback(work),
                    assertCurrent: (): void => {
                        if (
                            this.host.transactionVersion !== baseVersion ||
                            this.host.rowModel !== baseRows
                        )
                            throw new Error('Stale pivot command context');
                    },
                    restoreColumns,
                    expansion,
                    restorePivot: restore?.pivot,
                    sourceColumns,
                    suspended: retainedSuspended,
                    dormantColumns: restore?.dormantColumns,
                    pinnedTotals:
                        this.host.pendingPins?.totals ??
                        this.host.pinnedRowsController?.getSnapshot().totals ??
                        false,
                    rebuild: mutation !== undefined || change?.filterChanged === true,
                }),
            );
            const view = transition.nextView;
            let sourceView: Readonly<ClientDataResult> | undefined;
            // Turning grouping off keeps its runtime for the next `setRowGrouping`; flat state has
            // no source hierarchy to rebuild.
            const sourceGrouped =
                sourceRuntime !== undefined && sourceHierarchyState?.getSnapshot().mode !== 'flat';
            if (
                !view ||
                mutation ||
                change?.filterChanged ||
                restore?.hierarchy !== undefined ||
                (sourceGrouped && !this.host.hierarchy)
            ) {
                const processing = {
                    ...(change?.state ?? requested),
                    sort: view ? (suspended?.sort ?? []) : requested.sort,
                };
                if (sourceGrouped && sourceHierarchyState) {
                    const previous = isClientHierarchy(this.host.hierarchy)
                        ? this.host.hierarchy
                        : undefined;
                    const authored = sourceHierarchyState.getSnapshot();
                    if (authored.mode === 'flat')
                        throw new Error('Suspended hierarchy requires its source state');
                    hierarchyCommand = this.host.runValueProcessing(() =>
                        this.host.requireGrouping().prepareGridHierarchy(
                            {
                                rowModel: rows,
                                identity,
                                columnModel: this.host.columnModel,
                                valueService: this.host.valueService,
                                runtime: sourceRuntime!,
                                state: authored,
                                processing,
                                rowHeights: this.host.rowHeights,
                                ...this.host.pinnedHierarchyOptions(),
                            },
                            sourceHierarchyState!,
                            previous,
                        ),
                    );
                } else sourceView = this.host.createClientView(rows, processing, source);
            }
            const pagination =
                view?.pagination ?? hierarchyCommand?.view.pagination ?? sourceView!.pagination;
            const sort = view?.sort ?? requested.sort;
            change = this.host.stateModel.preparePatch({ ...requested, pagination, sort }, (id) =>
                view
                    ? view.kernel.schema.columns.some((column) => column.colId === id)
                    : this.host.columnModel.hasColumn(id),
            );
            const state = change?.state ?? current;
            const columns = transition.columns;
            const rowCount =
                view?.getCounts().pageRows ??
                hierarchyCommand?.view.counts.pageNodes ??
                sourceView!.view.windowLength;
            if (
                !restore &&
                !mutation &&
                !change &&
                !columns &&
                this.host.pendingPins === undefined &&
                JSON.stringify(previousState.pivot) === JSON.stringify(transition.nextState)
            )
                return false;
            const geometry = view && this.preparePivotRowGeometry(view);
            if (geometry) view.setPreparedGeometry(geometry);
            const presentation = view
                ? this.preparePivotPresentation(view, state, columns, {
                      rows,
                      identity,
                      details: restore?.details ?? this.host.initialDetails,
                      hierarchy: hierarchyCommand?.view.hierarchy,
                  })
                : this.host.preparePresentation(
                      state,
                      columns,
                      rowCount,
                      hierarchyCommand?.view.counts.visibleNodes ?? sourceView?.view.totalRowCount,
                      rows,
                      undefined,
                      rows.getSourceRowCount(),
                      sourceView?.view,
                      undefined,
                      hierarchyCommand?.view.hierarchy,
                      undefined,
                      {
                          pivot: null,
                          identity,
                          spanHierarchy: hierarchyCommand?.view.hierarchy ?? null,
                      },
                  );
            let restoredFocus: Readonly<FocusPosition> = null;
            if (view) {
                const requestedFocus =
                    restore?.focus === undefined ? this.host.getFocusPosition() : restore.focus;
                if (requestedFocus?.kind === 'pivotResult') {
                    if (
                        requestedFocus.cell.column.schemaKey !== view.kernel.schema.schemaKey &&
                        restore?.focus
                    )
                        throw new Error('Pivot focus belongs to a foreign schema');
                    const original = requestedFocus.cell.row;
                    let row = original;
                    let rank = view.getDisplayIndex(row);
                    while (rank === undefined && row.key.groupPath.length > 1) {
                        row = {
                            kind: 'pivotResult',
                            key: {
                                ...row.key,
                                groupPath: row.key.groupPath.slice(0, -1),
                                totalKind: 'none',
                            },
                        };
                        rank = view.getDisplayIndex(row);
                    }
                    const cols = getReachableLeafIds(presentation.layout);
                    const colId = resolveNearestLeaf(
                        requestedFocus.cell.column.colId,
                        cols,
                        getReachableLeafIds(this.host.columnModel.getLayoutSnapshot()),
                    );
                    if (rank !== undefined && colId)
                        restoredFocus = {
                            kind: 'pivotResult',
                            cell: {
                                row,
                                column: {
                                    kind: 'pivotColumn',
                                    schemaKey: view.kernel.schema.schemaKey,
                                    colId,
                                },
                            },
                        };
                } else if (
                    requestedFocus?.kind === 'header' &&
                    getReachableLeafIds(presentation.layout).includes(requestedFocus.colId)
                )
                    restoredFocus = requestedFocus;
                else if (requestedFocus?.kind === 'region') {
                    const snapshot = presentation.pinnedRows?.snapshot;
                    const rank = snapshot?.[requestedFocus.row.region].rows.findIndex(
                        (row) => JSON.stringify(row.address) === JSON.stringify(requestedFocus.row),
                    );
                    if (rank !== undefined && rank >= 0) restoredFocus = requestedFocus;
                }
            }
            if (!view && restore?.focus === undefined && suspended?.focus) {
                const saved = suspended.focus;
                const reachable = getReachableLeafIds(presentation.layout);
                if (saved.kind === 'header' && reachable.includes(saved.colId))
                    restoredFocus = saved;
                else if (saved.kind === 'fullWidth')
                    restoredFocus =
                        this.host.navigationCommands.prepareContentFocus(
                            saved,
                            presentation,
                            rows,
                            identity,
                            sourceView?.view,
                        )?.focus ?? null;
                else if (saved.kind === 'cell' && reachable.includes(saved.colId)) {
                    const row = saved.row;
                    let index: number | undefined;
                    if ('kind' in row && row.kind === 'node')
                        index = hierarchyCommand?.view.hierarchy.getNodeDisplayIndex(row.key);
                    else {
                        const sourceIndex =
                            'kind' in row && row.kind === 'source'
                                ? row.dataEpoch === identity.getDataEpoch()
                                    ? row.sourceIndex
                                    : undefined
                                : 'rowId' in row
                                  ? identity.getSourceIndexById(row.rowId)
                                  : undefined;
                        if (sourceIndex !== undefined) {
                            if (hierarchyCommand)
                                index =
                                    hierarchyCommand.view.hierarchy.getSourceDisplayIndex(
                                        sourceIndex,
                                    );
                            else if (sourceView) {
                                const rank =
                                    sourceView.view.mapping?.indexOf(sourceIndex) ?? sourceIndex;
                                if (
                                    rank >= sourceView.view.windowStart &&
                                    rank <
                                        sourceView.view.windowStart + sourceView.view.windowLength
                                )
                                    index = rank - sourceView.view.windowStart;
                            }
                        }
                    }
                    if (index !== undefined)
                        restoredFocus =
                            'kind' in row && row.kind === 'node'
                                ? {
                                      kind: 'cell',
                                      node: row,
                                      colId: saved.colId,
                                      displayIndex: index,
                                  }
                                : {
                                      kind: 'cell',
                                      rowId: 'rowId' in row ? (row.rowId ?? null) : null,
                                      colId: saved.colId,
                                      displayIndex: index,
                                  };
                }
            }
            const focus = this.host.focusModel.prepareFocus(restoredFocus);
            const selection =
                !view && suspended
                    ? this.host.selectionCommands.prepareRestoredSelection(
                          this.prunePivotSourceSelection(
                              suspended.selection,
                              rows,
                              identity,
                              sourceView?.view,
                              hierarchyCommand?.view.hierarchy,
                          ),
                          rows,
                          identity,
                          presentation.layout,
                          source,
                          false,
                          this.host.selectionModel,
                          hierarchyCommand?.view.hierarchy ?? null,
                      )
                    : null;
            if (restore?.suspended) {
                this.host.stateModel.preparePatch(
                    { ...current, sort: restore.suspended.sort },
                    (id) => this.host.columnModel.hasColumn(id),
                );
                this.host.selectionCommands.prepareRestoredSelection(
                    restore.suspended.selection,
                    rows,
                    identity,
                    presentation.layout,
                    source,
                    true,
                    this.host.selectionModel,
                    null,
                );
            }
            const restoredResult =
                restore?.selection?.version === 3 ? restore.selection : undefined;
            if (
                view &&
                restoredResult?.ranges.some(
                    (range) =>
                        range.rows.some(
                            (row) => row.key.schemaKey !== view.kernel.schema.schemaKey,
                        ) ||
                        range.columns.some(
                            (column) => column.schemaKey !== view.kernel.schema.schemaKey,
                        ),
                )
            )
                throw new Error('Result selection belongs to a foreign schema');
            const activeResult = restoredResult ?? this.host.selectionModel?.getResultSnapshot();
            const resultSelection = this.host.selectionModel?.prepareResultSelection(
                view
                    ? {
                          version: 3,
                          ranges: (activeResult?.ranges ?? []).filter(
                              (range) =>
                                  range.rows.every(
                                      (row) => view.getDisplayIndex(row) !== undefined,
                                  ) &&
                                  range.columns.every(
                                      (column) =>
                                          column.schemaKey === view.kernel.schema.schemaKey &&
                                          getReachableLeafIds(presentation.layout).includes(
                                              column.colId,
                                          ),
                                  ),
                          ),
                      }
                    : null,
                selection,
            );
            const history =
                mutation?.transaction && this.host.historyOptions !== false && !mutation.replay
                    ? this.host.withIdentityErrors(source, () =>
                          prepareRowHistory(
                              mutation.transaction!,
                              mutation.previousEpoch,
                              this.host.historyOptions as Readonly<Required<HistoryOptions>>,
                              mutation.cellChanges?.changes,
                          ),
                      )
                    : null;
            const renderer =
                mutation &&
                mutation.previous instanceof ClientSideRowModel &&
                this.host.hooks.prepareRowTransaction
                    ? this.host.runValueProcessing(() =>
                          this.host.hooks.prepareRowTransaction!(
                              mutation.previous as ClientSideRowModel<T>,
                              rows,
                          ),
                      )
                    : undefined;
            const rowsUnchanged =
                !initializing &&
                !mutation &&
                !change &&
                !columns &&
                !focus &&
                !resultSelection &&
                !hierarchyCommand &&
                restore?.hierarchy === undefined &&
                !presentation.pinnedRows?.dataChanged &&
                JSON.stringify(previousState.pivot) === JSON.stringify(transition.nextState) &&
                JSON.stringify(previousState.suspended) === JSON.stringify(transition.suspended) &&
                JSON.stringify(previousState.dormantColumns) ===
                    JSON.stringify(transition.dormantColumns);
            // Supplied pins hidden by the pivot still change, because the exit shows them, but
            // as a pin change alone: no row changes, and the selection anchor stays.
            if (
                rowsUnchanged &&
                presentation.pinnedRows?.snapshot === presentation.pinnedRows?.previous
            )
                return false;
            transition.assertCanCommit();
            hierarchyCommand?.assertCanCommit();
            if (change) this.host.stateModel.assertCanCommit(change);
            if (focus) this.host.focusModel.assertCanCommit(focus);
            if (selection) this.host.selectionModel!.assertCanCommit(selection);
            if (resultSelection) this.host.selectionModel!.assertResultCanCommit(resultSelection);
            presentation.pinnedRows?.assertCanCommit();
            presentation.preparedDetail?.assertCanCommit();
            transition.accept();
            accepted = true;
            if (change) this.host.stateModel.commitPrepared(change);
            if (columns) this.host.columnModel.commitPrepared(columns);
            if (hierarchyCommand) {
                const old = this.host.hierarchy;
                this.host.hierarchy = hierarchyCommand.commit();
                if (isClientHierarchy(old)) old.destroy();
            } else if (restore?.hierarchy?.mode === 'flat') {
                const old = this.host.hierarchy;
                this.host.hierarchy = null;
                if (isClientHierarchy(old)) old.destroy();
            }
            if (sourceHierarchyState !== this.host.hierarchyState) {
                this.host.hierarchyState?.destroy();
                this.host.hierarchyState = sourceHierarchyState;
            }
            this.host.hierarchyRuntime = sourceRuntime;
            if (sourceView)
                rows.commitDisplayView(sourceView.view, ++this.host.processingVersion, 'owned');
            else if (view && !rowsUnchanged) this.host.processingVersion++;
            if (mutation) {
                this.host.replaceRowModel(rows);
                this.host.commitIdentity(identity);
            }
            if (resultSelection) this.host.selectionModel!.commitResultSelection(resultSelection);
            else if (selection) this.host.selectionModel!.commitPrepared(selection);
            this.host.navigationCommands.commitReconciledFocus(focus);
            if (!rowsUnchanged) this.host.cellAnchor = null;
            renderer?.();
            let historyReason: HistoryChangedEvent['reason'] | undefined;
            if (mutation?.replay) {
                this.host.historyModel!.accept(mutation.replay);
                historyReason = mutation.replay.direction;
            } else if (history) {
                this.host.historyModel ??= new UndoRedoModel(
                    this.host.historyOptions as Readonly<Required<HistoryOptions>>,
                );
                this.host.historyModel.push(history, history);
                historyReason = 'record';
            } else if (mutation && this.host.historyModel?.clear()) historyReason = 'dataChange';
            if (initializing) {
                presentation.pinnedRows?.accept();
                presentation.preparedDetail?.commit();
                presentation.commit?.();
            } else
                this.host.finishMutation({
                    source,
                    state,
                    change,
                    columns,
                    previousState,
                    rowMutation: !rowsUnchanged,
                    presentation,
                    selection,
                    resultSelection,
                    focus,
                    resetScrollTop: !(
                        previousView &&
                        view &&
                        previousView.kernel === view.kernel &&
                        !restore?.pivot &&
                        source !== 'stateRestore' &&
                        !mutation &&
                        !change?.filterChanged &&
                        !change?.paginationChanged
                    ),
                    rowTransaction: mutation?.report,
                    cellChanges: mutation?.cellChanges,
                    historyReason,
                });
            this.pivotCommands.retire(previousView);
            return true;
        } finally {
            if (!accepted) {
                transition?.dispose();
                hierarchyCommand?.dispose();
                if (sourceHierarchyState !== this.host.hierarchyState)
                    sourceHierarchyState?.destroy();
            }
        }
    }

    private prunePivotSourceSelection(
        saved: Readonly<SelectionState>,
        rows: ClientSideRowModel<T>,
        identity: RowIdentityModel<T>,
        view?: Readonly<ClientDisplayView>,
        hierarchy?: ClientHierarchy<T>,
    ): Readonly<SelectionState> {
        return this.host.runValueProcessing(() => {
            const nextIdentity = identity.getSelectionIdentity();
            const retain =
                saved.rowIdentity.kind === 'stable'
                    ? nextIdentity.kind === 'stable'
                    : nextIdentity.kind === 'generated' &&
                      saved.rowIdentity.dataEpoch === nextIdentity.dataEpoch &&
                      saved.rowIdentity.strategy === nextIdentity.strategy;
            const exists = (id: string): boolean => identity.getSourceIndexById(id) !== undefined;
            const selected = retain ? saved.rowIds.filter(exists) : [];
            const visible = new Set<number>();
            if (
                view &&
                this.host.rowSelection !== false &&
                !this.host.rowSelection.retainHiddenSelection &&
                selected.length
            ) {
                const wanted = new Set(selected.map((id) => identity.getSourceIndexById(id)!));
                for (
                    let rank = view.windowStart;
                    rank < view.windowStart + view.windowLength;
                    rank++
                ) {
                    const index = view.mapping?.[rank] ?? rank;
                    if (wanted.has(index)) visible.add(index);
                }
            }
            const rowIds =
                view &&
                this.host.rowSelection !== false &&
                !this.host.rowSelection.retainHiddenSelection
                    ? selected.filter((id) => visible.has(identity.getSourceIndexById(id)!))
                    : selected;
            const validKey = (key: Readonly<CellKey>): boolean =>
                key.kind === 'id'
                    ? exists(key.rowId)
                    : key.kind === 'node'
                      ? hierarchy?.hasNode(key.node.key) === true
                      : key.dataEpoch === identity.getDataEpoch() &&
                        key.sourceIndex < rows.getSourceRowCount();
            const ranges = retain
                ? saved.ranges.filter(
                      (range) =>
                          range.colIds.every((id) => this.host.columnModel.hasColumn(id)) &&
                          validKey(range.anchor) &&
                          validKey(range.focus) &&
                          (range.rows.kind === 'ids'
                              ? range.rows.rowIds.every(exists)
                              : range.rows.kind === 'hierarchy' &&
                                hierarchy !== undefined &&
                                range.rows.schemaKey ===
                                    JSON.stringify([
                                        hierarchy.getState().mode,
                                        hierarchy.getState().columns,
                                    ])),
                  )
                : [];
            return Object.freeze({
                ...saved,
                rowIdentity: nextIdentity,
                rowIds: Object.freeze(rowIds),
                ...(saved.version === 1
                    ? {
                          version: 1 as const,
                          ranges: Object.freeze(
                              saved.ranges.filter((range) => ranges.includes(range)),
                          ),
                      }
                    : { version: 2 as const, ranges: Object.freeze(ranges) }),
            });
        });
    }

    preparePivotPresentation(
        view: PivotResultView,
        state: Readonly<LegacyGridState>,
        columns: PreparedColumnTransaction<T> | null,
        source?: Readonly<{
            rows: OwnedRowModel<T>;
            identity: RowIdentityModel<T>;
            details?: Readonly<import('../../types').DetailState>;
            hierarchy?: ClientHierarchy<T>;
            spanSourceEpoch?: string;
        }>,
        preparedSpans?: Readonly<PreparedSpanChange>,
    ): Readonly<PreparedPresentation<T>> {
        const counts = view.getCounts();
        const pins = this.host.runDatasourceCallback(() =>
            this.host.preparePinnedRowsPresentation(undefined, false, view),
        );
        const candidate: Readonly<GridPresentationCandidate<T>> = Object.freeze({
            state,
            pivotView: view,
            heightRows: source?.rows ?? this.host.rowModel,
            heightIdentity: source?.identity ?? this.host.getIdentityModel(),
            heightHierarchy:
                source?.hierarchy ??
                (isClientHierarchy(this.host.hierarchy) ? this.host.hierarchy : undefined),
            detailState: source?.details,
            ...(pins
                ? {
                      pinnedRows: pins,
                      pinnedRowsIntent:
                          this.host.pendingPins || pins.dataChanged
                              ? ('command' as const)
                              : ('external' as const),
                  }
                : {}),
            layout: columns?.layout ?? this.host.columnModel.getLayoutSnapshot(),
            rowCount: counts.pageRows,
            totalRowCount: counts.bodyRows,
            sourceRowCount: counts.sourceRows,
            eligibleRowCount: view.getEligibleRowCountForOverlay(),
        });
        const commit = this.host.hooks.preparePresentation
            ? this.host.runValueProcessing(() => this.host.hooks.preparePresentation!(candidate))
            : undefined;
        const spans =
            preparedSpans ??
            (this.host.spanCommands?.hasDeclarations
                ? this.host.prepareSpanChange(
                      candidate.layout,
                      counts.pageRows,
                      source?.rows ?? this.host.rowModel,
                      {
                          pivot: true,
                          identity: source?.identity,
                          sourceEpoch:
                              source?.spanSourceEpoch ??
                              (this.host.remoteSpanScope
                                  ? this.host.spanCommands.sourceEpoch
                                  : undefined),
                      },
                  )
                : undefined);
        spans?.assertCanCommit();
        return Object.freeze({
            ...candidate,
            commit,
            ...(spans ? { spans } : {}),
            ...(commit?.detailChange ? { preparedDetail: commit.detailChange } : {}),
            ...(commit?.pinnedBudget ? { pinnedBudget: commit.pinnedBudget } : {}),
        });
    }
}
