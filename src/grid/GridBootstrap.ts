import type { Grid } from './Grid';
import type {
    ColumnState,
    PaginationState,
    CellAddress,
    FocusPosition,
    SelectionState,
    SelectionStateV3,
    RowSelectionOptions,
    HierarchyState,
    PivotState,
} from '../types';
import { type NormalizedColumn } from '../model/ColumnModel';
import { GridCommandPipeline, type PreparedGridEditor } from './GridCommandPipeline.ts';
import { CellEligibilityError } from '../model/SelectionModel.ts';
import { FooterInteractionController } from './FooterInteractionController.ts';
import { ColumnResizeController } from './ColumnResizeController.ts';
import { ColumnReorderController } from './ColumnReorderController.ts';
import { ColumnMenuController, type ColumnMenuEntry } from './ColumnMenuController';
import { BodyMenuController, type BodyMenuEntry } from './BodyMenuController';
import type { BodyMenuTarget } from '../types';
import { ColumnMeasurement } from '../rendering/ColumnMeasurement.ts';
import { GridPresentationCoordinator } from './GridPresentationCoordinator';
import { GridRenderPipeline } from './GridRenderPipeline';
import { PinnedInputController } from './PinnedInputController';
import type { ColumnLayoutContext, ColumnPartition } from '../model/ColumnLayout';
import { type OwnedRowModel } from '../model/RowModel';
import { RowIdentityModel, getRowKeyId } from '../model/RowIdentityModel';
import { GridRowHeightController, type PreparedRowHeights } from './GridRowHeightController';
import { type FullWidthRowDescriptor } from './GridRowContentController.ts';
import type { RemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyView';
import { cellPoolCapacity, assertAdvancedPoolTotals } from '../rendering/LayoutCapacity.ts';
import { pinnedRowsWindow } from '../rendering/PinnedRowsWindow';
import type { GridDetailRowsController } from './GridDetailRowsController';
import { spanRowBounds } from '../rendering/RowGeometry';
import {
    getReachableLeafIds,
    getSpanBoundaryIndex,
    resolveNearestLeaf,
    type NavigationContext,
    type NavigationTarget,
} from '../model/GridNavigation';
import { GridFocusController } from './GridFocusController';
import { GridEditController } from './GridEditController.ts';
import { GridKeyboardController } from './GridKeyboardController';
import { GridSelectionController } from './GridSelectionController';
import { GridValueError } from '../model/ValueService';
import { EMPTY_DETAIL_STATE } from './GridStateV5';
import type { NormalizedGridOptions } from './GridOptionsModel';
import { defaultFullWidthHeight } from './RowHeightResolution.ts';
import type { LegacyGridStatePatch, SuspendedGridViewState } from '../types/state';
import type {
    DetailState,
    FullWidthFocusPosition,
    RealRowParams,
    RegionFocusPosition,
    RowHeightBounds,
    RowHeightOptions,
} from '../types/layout';
import type { PivotDormantColumnState, PivotResultFocusPosition } from '../types/pivot';
import type { NormalizedHierarchyOptions } from '../data/hierarchy/HierarchyNormalization';
import type { PreparedTreeInventory } from '../data/hierarchy/TreeIngestion';
import type {
    CellSelectionOptions,
    SelectionStateV1,
    SelectionStateV2,
} from '../types/interaction';
import type { NormalizedRowIdentity } from '../model/RowIdentityModel';

import type { ColumnModel } from '../model/ColumnModel';
import type { GridOptions } from '../types';
import { splitGridStateInput } from './GridStateModel';
import {
    normalizeHierarchyOptions,
    prepareHierarchyRestore,
    FLAT_HIERARCHY_STATE,
} from '../data/hierarchy/HierarchyNormalization';
import { snapshotGridRestoreIntent } from './GridStateV5';
import { isRemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyKind.ts';

type GridOwner<T extends object> = Grid<T>;

/** Grid-owned state and operations used by controller option factories; Grid remains their owner. */
export interface GridBootstrapHost<T extends object> {
    readonly api: GridOwner<T>;
    readonly stageColumnGroups: GridOwner<T>['stageColumnGroups'];
    readonly applyUiState: GridOwner<T>['applyUiState'];
    readonly assertActive: GridOwner<T>['assertActive'];
    readonly cellSelectionEnabled: GridOwner<T>['cellSelectionEnabled'];
    readonly modules: GridOwner<T>['modules'];
    readonly text: GridOwner<T>['text'];
    readonly columnMenuCommands: GridOwner<T>['columnMenuCommands'];
    readonly columnMenuController: GridOwner<T>['columnMenuController'];
    readonly bodyMenuCommands: GridOwner<T>['bodyMenuCommands'];
    readonly bodyMenuController: GridOwner<T>['bodyMenuController'];
    readonly columnModel: GridOwner<T>['columnModel'];
    readonly columnReorderController: GridOwner<T>['columnReorderController'];
    readonly columnResizeController: GridOwner<T>['columnResizeController'];
    readonly commandPipeline: GridOwner<T>['commandPipeline'];
    readonly committedMetrics: GridOwner<T>['committedMetrics'];
    readonly container: GridOwner<T>['container'];
    readonly destroyed: GridOwner<T>['destroyed'];
    readonly detailCommands: GridOwner<T>['detailCommands'];
    readonly detailController: GridOwner<T>['detailController'];
    readonly detailRows: GridOwner<T>['detailRows'];
    readonly direction: GridOwner<T>['direction'];
    displayedRowCount: GridOwner<T>['displayedRowCount'];
    readonly dom: GridOwner<T>['dom'];
    readonly editController: GridOwner<T>['editController'];
    readonly eventService: GridOwner<T>['eventService'];
    readonly focusController: GridOwner<T>['focusController'];
    readonly focusVisibility: GridOwner<T>['focusVisibility'];
    readonly footerRenderer: GridOwner<T>['footerRenderer'];
    readonly frameCoordinator: GridOwner<T>['frameCoordinator'];
    readonly getDetailState: GridOwner<T>['getDetailState'];
    readonly groupHeaderRenderer: GridOwner<T>['groupHeaderRenderer'];
    readonly handleFillKey: GridOwner<T>['handleFillKey'];
    readonly handleHistoryKey: GridOwner<T>['handleHistoryKey'];
    readonly hasActiveContentColumn: GridOwner<T>['hasActiveContentColumn'];
    readonly headerInteractionController: GridOwner<T>['headerInteractionController'];
    readonly headerRenderer: GridOwner<T>['headerRenderer'];
    readonly headerRowCount: GridOwner<T>['headerRowCount'];
    readonly hierarchyInputEnabled: GridOwner<T>['hierarchyInputEnabled'];
    hierarchyScrollAnchor: GridOwner<T>['hierarchyScrollAnchor'];
    readonly initialized: GridOwner<T>['initialized'];
    readonly isMenuAnchorVisible: GridOwner<T>['isMenuAnchorVisible'];
    readonly minCenterWidth: GridOwner<T>['minCenterWidth'];
    readonly onExternalScroll: GridOwner<T>['onExternalScroll'];
    readonly overlayRenderer: GridOwner<T>['overlayRenderer'];
    pendingCommandPresentation: GridOwner<T>['pendingCommandPresentation'];
    readonly pinnedInput: GridOwner<T>['pinnedInput'];
    readonly pinnedRowsRenderer: GridOwner<T>['pinnedRowsRenderer'];
    readonly rowContentController: GridOwner<T>['rowContentController'];
    readonly rowHeightController: GridOwner<T>['rowHeightController'];
    readonly rowPool: GridOwner<T>['rowPool'];
    readonly rowRenderer: GridOwner<T>['rowRenderer'];
    readonly rowSelectionOptions: GridOwner<T>['rowSelectionOptions'];
    readonly scheduleRender: GridOwner<T>['scheduleRender'];
    readonly selectionController: GridOwner<T>['selectionController'];
    readonly setHierarchyInputEnabled: GridOwner<T>['setHierarchyInputEnabled'];
    readonly startCellEditing: GridOwner<T>['startCellEditing'];
    readonly stateModel: GridOwner<T>['stateModel'];
    readonly supportsProcessing: GridOwner<T>['supportsProcessing'];
    readonly surfaceCoordinator: GridOwner<T>['surfaceCoordinator'];
    readonly transactionQueue: GridOwner<T>['transactionQueue'];
    readonly valueService: GridOwner<T>['valueService'];
    readonly viewportModel: GridOwner<T>['viewportModel'];
}

export function createCommandPipelineOptions<T extends object>(
    grid: GridBootstrapHost<T>,
    normalized: NormalizedGridOptions<T>,
    restoredPivot: Readonly<PivotState> | undefined,
    initialState:
        | {
              readonly processing: Readonly<LegacyGridStatePatch>;
              readonly columns?: Readonly<ColumnState>;
              readonly selection?: Readonly<SelectionState | SelectionStateV3>;
              readonly hierarchy?: Readonly<HierarchyState>;
              readonly focus?: Readonly<
                  FullWidthFocusPosition | RegionFocusPosition | PivotResultFocusPosition
              > | null;
              readonly pivot?: Readonly<PivotState>;
              readonly dormantColumns?: readonly Readonly<PivotDormantColumnState>[];
              readonly suspended?: Readonly<SuspendedGridViewState> | null;
              readonly details?: Readonly<DetailState>;
              readonly pinnedTotals?:
                  | false
                  | Readonly<import('../types/layout').PinnedTotalsOptions>;
          }
        | undefined,
    rowHeight: number,
    heightBounds: Readonly<Required<RowHeightBounds>>,
    advancedRows: boolean,
    variableHeights: false | Readonly<RowHeightOptions<T>>,
    currentRowModel: OwnedRowModel<T>,
    // The constructor's row model variable stays the single owner read by its state validator.
    replaceCurrentRowModel: (rowModel: OwnedRowModel<T>) => void,
    hierarchy: Readonly<NormalizedHierarchyOptions<T>>,
    configuredHierarchy: Readonly<NormalizedHierarchyOptions<T>>,
    tree: Readonly<PreparedTreeInventory<T>> | undefined,
    identityRequired: boolean,
    identityEager: boolean,
    identityModel: RowIdentityModel<T>,
    createUUID: () => string,
    detailEnabled: boolean,
    columnMeasurement: ColumnMeasurement<T>,
    fullWidthClassifier: ((params: Readonly<RealRowParams<T>>) => boolean) | undefined,
    sourceInitialColumns: Readonly<ColumnState> | undefined,
    stagedConstructorRestore: boolean,
    initialSelection: Readonly<SelectionStateV1> | Readonly<SelectionStateV2> | undefined,
): ConstructorParameters<typeof GridCommandPipeline<T>>[0] {
    return {
        cellSpans: normalized.cellSpans,
        initialPivot:
            restoredPivot === undefined
                ? normalized.pivot
                : restoredPivot.enabled
                  ? restoredPivot
                  : false,
        initialPivotRestore: restoredPivot?.enabled ? initialState : undefined,
        pivotRuntime: normalized.pivotRuntime,
        rowHeight,
        rowHeightBounds: heightBounds,
        pinnedRows: normalized.pinnedRows,
        pinnedTotals: initialState?.pinnedTotals ?? normalized.pinnedTotals,
        rowHeights: !advancedRows
            ? undefined
            : Object.freeze({
                  estimate: rowHeight,
                  minHeight: heightBounds.minHeight,
                  maxHeight: heightBounds.maxHeight,
                  getHeight: variableHeights === false ? undefined : variableHeights.getHeight,
                  getFullWidth: normalized.getFullWidth,
                  fullWidthHeight: normalized.fullWidthHeight,
              }),
        rowModel: currentRowModel,
        hierarchy: hierarchy.mode === 'flat' ? undefined : hierarchy,
        hierarchyAdapters:
            configuredHierarchy.mode === 'flat'
                ? undefined
                : { [configuredHierarchy.mode]: configuredHierarchy },
        tree,
        rowIdGetter: normalized.getRowId,
        rowIdentity: normalized.rowIdentity,
        identityRequired,
        identityEager,
        identityModel,
        rowSelection: normalized.rowSelection,
        cellSelection: normalized.cellSelection,
        history: normalized.history,
        fill: normalized.fill,
        createUUID,
        stateModel: grid.stateModel,
        columnModel: grid.columnModel,
        valueService: grid.valueService,
        eventService: grid.eventService,
        hooks: {
            getPinnedBudget: (): import('../model/PinnedRowModel').PinnedRowBudget | undefined =>
                grid.committedMetrics?.pinnedRows,
            prepareRowHeights: advancedRows,
            detailEnabled,
            getDetailState: (): Readonly<import('../types').DetailState> =>
                grid.destroyed
                    ? (grid.detailController?.getState() ?? EMPTY_DETAIL_STATE)
                    : grid.getDetailState(),
            measureColumnWidths: (ids): readonly number[] =>
                columnMeasurement.measure(
                    ids,
                    grid.commandPipeline.getRowModel(),
                    grid.stateModel.getCommittedState().sort,
                    grid.commandPipeline.getHierarchyView(),
                    grid.commandPipeline.getPivotView(),
                    grid.commandPipeline.getSpanProjection(),
                ),
            captureColumnContext: (): Readonly<ColumnLayoutContext> =>
                grid.frameCoordinator.captureColumnContext(),
            stageColumnGroups: (groups, columnIds): { accept(): void; discard(): void } =>
                grid.stageColumnGroups(groups, columnIds),
            preparePresentation: (candidate): (() => void) =>
                grid.frameCoordinator.preparePresentation(candidate),
            prepareHierarchyInteraction: (view): Readonly<{ commit: () => void }> => ({
                commit: (): void => grid.setHierarchyInputEnabled(view !== null),
            }),
            prepareRowTransaction: (previous, next): (() => void) =>
                grid.rowRenderer.prepareRowTransaction(previous, next),
            prepareEditor: (candidate, data, column): PreparedGridEditor | false | undefined =>
                !grid.editController
                    ? undefined
                    : grid.focusVisibility.canFocus({
                            kind: 'cell',
                            rowId: candidate.rowId,
                            displayIndex: candidate.displayIndex,
                            colId: candidate.colId,
                        })
                      ? grid.editController.prepare(candidate, data, column)
                      : false,
            assertActive: (): void => grid.assertActive(),
            onRowModelChanged: (rowModel): void => {
                grid.hierarchyScrollAnchor = null;
                replaceCurrentRowModel(rowModel);
            },
            onDataEpochChanged: (): void => grid.transactionQueue?.cancel('dataEpochChanged'),
            resetScrollTop: (): void => {
                grid.frameCoordinator.resetCommandScrollTop();
            },
            updatePresentation: (state): void => grid.frameCoordinator.updatePresentation(state),
            scheduleRender: (): void => grid.scheduleRender(),
            onMutationAccepted: (source, version, resetScrollTop): void => {
                // A newer presentation must not discard an unfinished accepted reset.
                grid.pendingCommandPresentation = {
                    source,
                    version,
                    resetScrollTop:
                        resetScrollTop || grid.pendingCommandPresentation?.resetScrollTop === true,
                };
            },
            onPresentationFailure: (cause, source): void => {
                if (!grid.initialized) throw cause;
                grid.frameCoordinator.handlePresentationFailure(cause, source);
            },
            ensureVisible: (request): boolean => grid.focusVisibility.ensureVisibility(request),
            canFocus: (position): boolean => grid.focusVisibility.canFocus(position),
            getFullWidthAddress: normalized.getFullWidth
                ? (index): Readonly<import('../types/layout').RealRowAddress> | undefined =>
                      grid.focusVisibility.getFullWidthFocusAddress(index)
                : undefined,
            assertCellRows: normalized.getFullWidth
                ? (first, last): void => {
                      if (grid.rowHeightController?.hasFullWidthRows(first, last))
                          throw new CellEligibilityError();
                  }
                : undefined,
            assertCellSource: normalized.getFullWidth
                ? (index, params): void =>
                      grid.focusVisibility.assertFullWidthSourceCell(
                          index,
                          fullWidthClassifier!,
                          params,
                      )
                : undefined,
            focusDom: (): void => grid.focusController.requestDomFocus(),
        },
        initialColumns: sourceInitialColumns,
        initialDetails: stagedConstructorRestore ? undefined : initialState?.details,
        initialSelection,
    };
}

export function createColumnMenuOptions<T extends object>(
    grid: GridBootstrapHost<T>,
): ConstructorParameters<typeof ColumnMenuController>[0] {
    return {
        root: grid.dom.gridContainer,
        header: grid.dom.header,
        getItems: (id): readonly ColumnMenuEntry[] => grid.columnMenuCommands.getEntries(id),
        getLayoutVersion: (): number => grid.columnModel.getLayoutSnapshot().layoutVersion,
        isAnchorVisible: (id): boolean =>
            grid.hasActiveContentColumn(id) && grid.isMenuAnchorVisible(id),
        getDirection: (): 'ltr' | 'rtl' => grid.direction,
        requestFrame: (): void => grid.scheduleRender(),
        onReturnFocus: (id): void => grid.focusController.restoreHeaderFocus(id),
        onReturnFocusTo: (element): void => {
            if (element === grid.dom.gridRoot) grid.focusController.returnRootFocus();
            else grid.commandPipeline.runDomFocus(() => element.focus({ preventScroll: true }));
        },
        onOpen: (id): void => grid.focusController.captureHeaderAnchor(id),
        onError: (operation, id, cause): void => {
            if (!(cause instanceof GridValueError))
                grid.commandPipeline.emitMenuError(operation, id, cause);
        },
    };
}

export function createBodyMenuOptions<T extends object>(
    grid: GridBootstrapHost<T>,
): ConstructorParameters<typeof BodyMenuController>[0] {
    const pipeline = grid.commandPipeline;
    const silent = { focusDom: false, ensureVisible: false } as const;
    const probe = (run: () => unknown): Readonly<BodyMenuTarget> | null => {
        try {
            const focus = pipeline.probeFocus(run);
            return focus && focus.kind !== 'header' ? focus : null;
        } catch {
            // A target that cannot be focused, for example during value processing, has no menu.
            return null;
        }
    };
    return {
        text: grid.text,
        container: grid.dom.gridContainer,
        root: grid.dom.gridRoot,
        hasItems: (): boolean => grid.bodyMenuCommands.hasItems(),
        resolvePointerTarget: (row, cell): Readonly<BodyMenuTarget> | null => {
            const colId = cell?.dataset.columnId;
            const region = row.dataset.pinnedRegion;
            if (region === 'top' || region === 'bottom') {
                const rank = Number(row.dataset.pinnedRowIndex);
                const pinned = pipeline.getPinnedRowsSnapshot()?.[region].rows[rank];
                return pinned && colId
                    ? probe(() =>
                          pipeline.setFocusedRegionCell(pinned.address, colId, silent, 'ui'),
                      )
                    : null;
            }
            const displayIndex = Number(row.dataset.rowIndex);
            if (!Number.isSafeInteger(displayIndex) || displayIndex < 0 || !colId) return null;
            if (grid.focusVisibility.getFullWidthFocusAddress(displayIndex)) return null;
            if (pipeline.getPivotView()) {
                const pivotCell = pipeline.pivotCellAt(displayIndex, colId);
                return pivotCell
                    ? probe(() => pipeline.setFocusedPivotCell(pivotCell, silent, 'ui'))
                    : null;
            }
            return probe(() =>
                pipeline.setFocusedCell({ row: { displayIndex }, colId }, silent, 'ui'),
            );
        },
        getKeyboardTarget: (): Readonly<BodyMenuTarget> | null => {
            const focus = pipeline.getFocusPosition();
            return focus && focus.kind !== 'header' ? focus : null;
        },
        getTargetElement: (target): HTMLElement | null =>
            grid.focusVisibility.getBoundFocusTarget(target),
        revealKeyboardTarget: (): void => grid.focusVisibility.enterNavigationFocus(true),
        getItems: (target, isInSelection): readonly BodyMenuEntry[] =>
            grid.bodyMenuCommands.getEntries(target, isInSelection),
        getDirection: (): 'ltr' | 'rtl' => grid.direction,
        requestFrame: (): void => grid.scheduleRender(),
        returnFocus: (element): void => {
            if (element === grid.dom.gridRoot) grid.focusController.returnRootFocus();
            else pipeline.runDomFocus(() => element.focus({ preventScroll: true }));
        },
        onError: (operation, target, cause): void => {
            if (cause instanceof GridValueError) return;
            const colId =
                target.kind === 'pivotResult'
                    ? target.cell.column.colId
                    : target.kind === 'fullWidth'
                      ? undefined
                      : target.colId;
            pipeline.emitMenuError(operation, colId, cause);
        },
    };
}

export function createFooterInteractionOptions<T extends object>(
    grid: GridBootstrapHost<T>,
): ConstructorParameters<typeof FooterInteractionController>[0] {
    return {
        root: grid.dom.footer,
        getPaginationState: (): Readonly<PaginationState> =>
            grid.stateModel.getSnapshot().pagination,
        getTotalRowCount: (): number =>
            grid.commandPipeline.getHierarchyCounts()?.visibleNodes ??
            grid.commandPipeline.getRowModel().getTotalRowCount(),
        onCommand: (command): void =>
            grid.applyUiState({
                version: 1,
                pagination: command.pagination,
            }),
        onUnpinAll: (): void =>
            grid.commandPipeline.applyColumnStatePatch(
                {
                    version: 1,
                    columns: grid.columnModel
                        .getColumnState()
                        .columns.map((column) => ({ colId: column.colId, pinned: null })),
                },
                'ui',
            ),
        onClearPinnedRows: (): void => {
            const doc = grid.container.ownerDocument;
            const owned = grid.dom.footer.contains(doc.activeElement);
            const before = grid.commandPipeline.getPinnedRowsSnapshot();
            try {
                grid.commandPipeline.clearPinnedRows('ui');
            } finally {
                const active = doc.activeElement;
                if (
                    owned &&
                    before !== grid.commandPipeline.getPinnedRowsSnapshot() &&
                    (active === doc.body || grid.dom.gridContainer.contains(active))
                )
                    grid.focusController.requestDomFocus();
            }
        },
    };
}

export function createColumnResizeOptions<T extends object>(
    grid: GridBootstrapHost<T>,
): ConstructorParameters<typeof ColumnResizeController>[0] {
    return {
        root: grid.dom.gridContainer,
        header: grid.dom.header,
        getColumn: (id): Readonly<NormalizedColumn<T>> | undefined =>
            [
                grid.columnModel.getLayoutSnapshot().start,
                grid.columnModel.getLayoutSnapshot().center,
                grid.columnModel.getLayoutSnapshot().end,
            ]
                .flatMap((partition) => partition.columns)
                .find((column) => column.colId === id) ?? grid.columnModel.getVisualColumnById(id),
        getLayoutVersion: (): number => grid.columnModel.getLayoutSnapshot().layoutVersion,
        getDirection: (): 'ltr' | 'rtl' => grid.direction,
        onWidth: (id, width): void => grid.commandPipeline.setColumnWidth(id, width, 'ui'),
        onAutoSize: (id): void => {
            try {
                grid.commandPipeline.autoSizeColumns([id], 'ui');
            } catch (error) {
                if (!(error instanceof GridValueError)) throw error;
            }
        },
    };
}

export function createColumnReorderOptions<T extends object>(
    grid: GridBootstrapHost<T>,
): ConstructorParameters<typeof ColumnReorderController>[0] {
    return {
        root: grid.dom.gridContainer,
        header: grid.dom.header,
        getColumn: (id): Readonly<NormalizedColumn<T>> | undefined =>
            grid.columnModel.getVisualColumnById(id),
        getState: (): Readonly<ColumnState> => grid.columnModel.getColumnState(),
        getLayout: (id): Readonly<ColumnPartition<T>> => {
            const pin = grid.columnModel.getVisualColumnById(id)?.pinned;
            const layout = grid.columnModel.getLayoutSnapshot();
            return pin === 'start' ? layout.start : pin === 'end' ? layout.end : layout.center;
        },
        getDirection: (): 'ltr' | 'rtl' => grid.direction,
        getSurface: (id): Readonly<{ left: number; right: number; scrollable: boolean }> => {
            const pin = grid.columnModel.getVisualColumnById(id)?.pinned;
            const node =
                pin === 'start'
                    ? grid.dom.headerPinnedStart
                    : pin === 'end'
                      ? grid.dom.headerPinnedEnd
                      : grid.dom.headerViewport;
            const rect = node.getBoundingClientRect();
            return { left: rect.left, right: rect.right, scrollable: !pin };
        },
        getScrollOffset: (id): number => {
            const pin = grid.columnModel.getVisualColumnById(id)?.pinned;
            const layout = grid.columnModel.getLayoutSnapshot();
            return pin === 'start'
                ? layout.start.clipOffset
                : pin === 'end'
                  ? layout.end.clipOffset
                  : grid.surfaceCoordinator.getViewportSnapshot().scrollLeft;
        },
        writeScrollOffset: (offset): void =>
            grid.surfaceCoordinator.writeOffsets(
                offset,
                grid.surfaceCoordinator.getNativeOffsets().scrollTop,
            ),
        getLayoutVersion: (): number => grid.columnModel.getLayoutSnapshot().layoutVersion,
        onMove: (id, index): void => grid.commandPipeline.moveColumn(id, index, 'ui'),
        requestFrame: (): void => grid.scheduleRender(),
    };
}

export function createPinnedInputOptions<T extends object>(
    grid: GridBootstrapHost<T>,
): ConstructorParameters<typeof PinnedInputController>[0] {
    return {
        surfaces: [
            grid.dom.bodyPinnedStart,
            grid.dom.bodyPinnedEnd,
            grid.dom.headerPinnedStart,
            grid.dom.headerPinnedEnd,
        ],
        document: grid.container.ownerDocument,
        getRowHeight: (): number => grid.viewportModel.getRowHeight(),
        interactionRoot: grid.dom.gridRoot,
        getPosition: (): Readonly<{ x: number; y: number }> => {
            const offsets = grid.surfaceCoordinator.getNativeOffsets();
            return { x: offsets.scrollLeft, y: offsets.scrollTop };
        },
        moveNative: (dx, dy): Readonly<{ x: number; y: number }> =>
            grid.surfaceCoordinator.moveNativeOffsets(dx, dy, grid.onExternalScroll),
        getBounds: (): Readonly<{ width: number; height: number }> => ({
            width: grid.surfaceCoordinator.getGeometry().centerWidth,
            height: grid.committedMetrics?.nativeHeight ?? 0,
        }),
        requestFrame: (): void => grid.scheduleRender(),
    };
}

export function createRowHeightOptions<T extends object>(
    grid: GridBootstrapHost<T>,
    getRowHeight: () => number,
    heightBounds: Readonly<Required<RowHeightBounds>>,
    variableHeights: false | Readonly<RowHeightOptions<T>>,
    normalized: NormalizedGridOptions<T>,
    heightIdGetter: ((row: T, index: number) => string) | undefined,
    heightIdentity: Readonly<NormalizedRowIdentity<T>> | null,
): ConstructorParameters<typeof GridRowHeightController<T>>[0] {
    return {
        viewport: grid.viewportModel,
        getRowHeight,
        bounds: heightBounds,
        options: variableHeights === false ? {} : variableHeights,
        getContext: (): string =>
            `${grid.commandPipeline.getRowProjectionStamp()}:${grid.columnModel.getLayoutSnapshot().layoutVersion}`,
        getContentContext: normalized.getFullWidth
            ? (): string => grid.commandPipeline.getRowProjectionStamp()
            : undefined,
        getContentRows: normalized.getFullWidth
            ? (): ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>> =>
                  grid.rowContentController!.getRows()
            : undefined,
        getMeasurementCapacity: normalized.getFullWidth
            ? (): number => grid.rowContentController!.getMeasurementCapacity()
            : undefined,
        getHierarchy: normalized.getFullWidth
            ? ():
                  | ReturnType<GridCommandPipeline<T>['getClientHierarchy']>
                  | RemoteHierarchyView<T> => {
                  const view = grid.commandPipeline.getHierarchyView();
                  return isRemoteHierarchyView(view)
                      ? view
                      : grid.commandPipeline.getClientHierarchy();
              }
            : undefined,
        getFullWidth: normalized.getFullWidth,
        getFullWidthHeight: normalized.getFullWidth
            ? (): number => defaultFullWidthHeight(getRowHeight(), normalized.fullWidthEstimate)
            : undefined,
        fullWidthFollowsRowHeight: normalized.fullWidthEstimate === undefined,
        getKey: heightIdGetter
            ? (params): string => heightIdGetter(params.data, params.sourceIndex)
            : heightIdentity?.kind === 'key'
              ? (params): string => getRowKeyId(params.data, heightIdentity.keys)
              : undefined,
        getOffsets: (): Readonly<{ scrollTop: number; scrollLeft: number }> =>
            grid.surfaceCoordinator.getNativeOffsets(),
        writeOffsets: (left, top): void => {
            grid.surfaceCoordinator.writeOffsets(left, top);
        },
    };
}

export function createPresentationOptions<T extends object>(
    grid: GridBootstrapHost<T>,
    normalized: NormalizedGridOptions<T>,
    advancedRows: boolean,
    columnOverscan: number,
    detailEnabled: boolean,
): ConstructorParameters<typeof GridPresentationCoordinator<T>>[0] {
    return {
        container: grid.container,
        dom: grid.dom,
        direction: grid.direction,
        minCenterWidth: grid.minCenterWidth,
        minBodyHeight: normalized.minBodyHeight,
        commitPinnedRowsLayout: (snapshot, metrics): void =>
            grid.frameCoordinator.commitPinnedRowsLayout(snapshot, metrics),
        acceptRowGeometry: !advancedRows
            ? undefined
            : (heights, invalidation): void => {
                  grid.commandPipeline.runDatasourceCallback(() => {
                      heights?.assertCanCommit?.();
                      invalidation?.assertCanCommit();
                      heights?.accept?.();
                  });
              },
        validatePoolCapacity: (candidate, metrics, geometry): void => {
            const pins = candidate.pinnedRows?.snapshot;
            if (
                !advancedRows &&
                (!pins || pins.top.rows.length + pins.bottom.rows.length === 0) &&
                !candidate.spanRowReserve
            )
                return;
            grid.rowPool.assertCanEnsureCapacity(
                grid.viewportModel.getRequiredRowCapacityFor(metrics.nativeHeight, geometry) +
                    (candidate.spanRowReserve ?? 0),
                cellPoolCapacity(
                    candidate.layout,
                    Math.max(
                        0,
                        metrics.nativeWidth -
                            (metrics.nativeGutter > 0 ? 0 : metrics.overlayGuard) -
                            candidate.layout.start.clipWidth -
                            candidate.layout.end.clipWidth,
                    ),
                    columnOverscan,
                ),
                grid.dom.bodyRowContent !== undefined,
                detailEnabled,
            );
            if (pins || candidate.spanRowReserve) {
                const cells = cellPoolCapacity(
                    candidate.layout,
                    Math.max(
                        0,
                        metrics.nativeWidth -
                            (metrics.nativeGutter > 0 ? 0 : metrics.overlayGuard) -
                            candidate.layout.start.clipWidth -
                            candidate.layout.end.clipWidth,
                    ),
                    columnOverscan,
                );
                const bodyRows = Math.max(
                    grid.rowPool.getRowCapacity(),
                    grid.viewportModel.getRequiredRowCapacityFor(metrics.nativeHeight, geometry) +
                        (candidate.spanRowReserve ?? 0),
                );
                let shells =
                    bodyRows *
                    (1 + Number(grid.dom.bodyRowContent !== undefined) + Number(detailEnabled));
                let pooledCells = bodyRows * Math.max(cells, grid.rowPool.getCellCapacityPerRow());
                const hasColumns =
                    candidate.layout.start.columns.length +
                        candidate.layout.center.columns.length +
                        candidate.layout.end.columns.length >
                    0;
                for (const region of ['top', 'bottom'] as const) {
                    if (!pins?.[region].rows.length) continue;
                    const range = hasColumns
                        ? pinnedRowsWindow(
                              pins[region].geometry,
                              region === 'top'
                                  ? (metrics.pinnedRows?.topClip ?? 0)
                                  : (metrics.pinnedRows?.bottomClip ?? 0),
                          )
                        : { first: 0, last: -1 };
                    const retained = grid.pinnedRowsRenderer?.getRetainedCapacity(region) ?? [0, 0];
                    const rows = Math.max(range.last + 1, retained[0]);
                    shells += rows;
                    pooledCells += rows * Math.max(cells, retained[1]);
                }
                assertAdvancedPoolTotals(shells, pooledCells);
            }
        },
        prepareRowGeometry: !advancedRows
            ? undefined
            : (candidate): PreparedRowHeights =>
                  grid.frameCoordinator.prepareAdvancedRowGeometry(candidate),
        viewport: grid.viewportModel,
        surfaces: grid.surfaceCoordinator,
        footer: grid.footerRenderer,
        overlay: grid.overlayRenderer,
        pinnedInput: grid.pinnedInput,
        cancelInteraction: (): void => grid.frameCoordinator.cancelPresentationInteraction(),
        getProjectionStamp: (): string => grid.commandPipeline.getRowProjectionStamp(),
        getPivotView: (): ReturnType<GridCommandPipeline<T>['getPivotView']> =>
            grid.commandPipeline.getPivotView(),
        isEstimated: (): boolean => grid.frameCoordinator.hasEstimatedCount(),
        setRowCount: (count): void => {
            grid.displayedRowCount = count;
        },
        updatePresentation: (state): void => grid.frameCoordinator.updatePresentation(state),
        getOverlayFlags: (state): { filtered?: boolean; loading?: boolean; error?: boolean } =>
            grid.frameCoordinator.getRemoteOverlayFlags(state),
    };
}

export function createFocusControllerOptions<T extends object>(
    grid: GridBootstrapHost<T>,
    normalized: NormalizedGridOptions<T>,
    cellSelection: false | Readonly<CellSelectionOptions>,
    rowSelection: false | Readonly<RowSelectionOptions>,
): ConstructorParameters<typeof GridFocusController>[0] {
    return {
        text: grid.text,
        root: grid.dom.gridRoot,
        ownedUiRoot: grid.dom.gridContainer,
        isOwnedPopup: (target): boolean =>
            (grid.columnMenuController?.ownsTarget(target) ?? false) ||
            (grid.bodyMenuController?.ownsTarget(target) ?? false),
        ariaLabel: normalized.ariaLabel,
        getRegionControl: (position): HTMLElement | null =>
            Array.from(
                grid.focusVisibility
                    .getBoundFocusTarget(position)
                    ?.querySelectorAll<HTMLElement>(
                        'button, input, select, textarea, a[href], [tabindex]',
                    ) ?? [],
            ).find(
                (element) =>
                    !element.hidden &&
                    !element.hasAttribute('disabled') &&
                    element.getAttribute('aria-disabled') !== 'true' &&
                    element.closest('.grid-interaction-root') === grid.dom.gridRoot &&
                    element.getClientRects().length > 0,
            ) ?? null,
        onRegionCellClick: (region, rank, colId, focusDom): boolean => {
            const row = grid.commandPipeline.getPinnedRowsSnapshot()?.[region].rows[rank];
            return (
                row !== undefined &&
                grid.commandPipeline.setFocusedRegionCell(
                    row.address,
                    colId,
                    { focusDom, ensureVisible: false },
                    'ui',
                )
            );
        },
        ariaLabelledBy: normalized.ariaLabelledBy,
        getPosition: (): Readonly<FocusPosition> => grid.commandPipeline.getFocusPosition(),
        getBoundTarget: (position): HTMLElement | null =>
            grid.focusVisibility.getBoundFocusTarget(position),
        getBodyControl: (position): HTMLElement | null =>
            position.kind === 'pivotResult'
                ? grid.columnModel.getVisualColumnById(position.cell.column.colId)?.kind !==
                      'pivotGroup' ||
                  grid.commandPipeline.getPivotView()?.getDisplayIndex(position.cell.row) ===
                      undefined
                    ? null
                    : grid.rowRenderer.getBoundGroupToggle(
                          grid.commandPipeline.getPivotView()!.getDisplayIndex(position.cell.row)!,
                      )
                : grid.focusVisibility.getBoundFocusTarget(position)
                  ? grid.columnModel.getColumnById(position.colId)?.kind === 'hierarchy'
                      ? grid.rowRenderer.getBoundGroupToggle(position.displayIndex)
                      : (grid.rowRenderer.getBoundDetailToggle(
                            position.displayIndex,
                            position.colId,
                        ) ??
                        grid.rowRenderer.getBoundCheckbox(position.displayIndex, position.colId))
                  : null,
        getHeaderControls: (id): readonly HTMLElement[] =>
            grid.isMenuAnchorVisible(id)
                ? Array.from(
                      grid.headerRenderer
                          .getBoundHeader(id)
                          ?.querySelectorAll<HTMLElement>('[data-header-control]') ?? [],
                  ).filter(
                      (control) =>
                          !control.hidden &&
                          !control.hasAttribute('disabled') &&
                          control.getAttribute('aria-disabled') !== 'true',
                  )
                : [],
        getColumnOrder: (): readonly string[] =>
            getReachableLeafIds(grid.columnModel.getLayoutSnapshot()),
        hasHeaderControls: (id): boolean => {
            const column = grid.columnModel.getVisualColumnById(id);
            return (
                grid.focusVisibility.canFocus({ kind: 'header', colId: id }) &&
                Boolean(
                    column?.isResizable ||
                    column?.isMovable ||
                    (grid.columnMenuController && column?.kind !== 'selection') ||
                    (grid.focusVisibility.getCheckboxColumnId() === id &&
                        !grid.commandPipeline.getRowSelectionSummary().disabled),
                )
            );
        },
        canOpenMenu: (id): boolean =>
            grid.columnMenuController !== null &&
            grid.hasActiveContentColumn(id) &&
            grid.focusVisibility.canFocus({ kind: 'header', colId: id }),
        openMenu: (id): boolean =>
            grid.hasActiveContentColumn(id) && (grid.columnMenuController?.open(id) ?? false),
        onHeaderReturn: (id, previous): string | null => {
            const resolved = resolveNearestLeaf(
                id,
                getReachableLeafIds(grid.columnModel.getLayoutSnapshot()),
                previous,
            );
            if (resolved)
                grid.commandPipeline.setFocusedHeader(
                    resolved,
                    { focusDom: false, ensureVisible: false },
                    'ui',
                );
            else
                grid.commandPipeline.setFocusedCell(
                    null,
                    { focusDom: false, ensureVisible: false },
                    'ui',
                );
            return resolved ?? null;
        },
        cancelHeaderGestures: (): void => {
            grid.columnResizeController.cancel();
            grid.columnReorderController.cancel();
        },
        onEntry: (pointer): void => grid.focusVisibility.enterNavigationFocus(!pointer),
        onBodyCellClick:
            cellSelection === false && (rowSelection === false || !rowSelection.selectOnRowClick)
                ? (displayIndex, colId): boolean =>
                      grid.commandPipeline.setFocusedCell(
                          { row: { displayIndex }, colId },
                          { ensureVisible: false },
                          'ui',
                      )
                : undefined,
        requestFrame: (): void => grid.scheduleRender(),
        focusElement: (element): void =>
            grid.commandPipeline.runDomFocus(() => element.focus({ preventScroll: true })),
    };
}

export function createEditControllerOptions<T extends object>(
    grid: GridBootstrapHost<T>,
): ConstructorParameters<typeof GridEditController<T>>[0] {
    return {
        text: grid.text,
        root: grid.dom.gridRoot,
        api: grid.api,
        commands: grid.commandPipeline,
        events: grid.eventService,
        getColumn: (id): Readonly<NormalizedColumn<T>> | undefined =>
            grid.columnModel.getVisualColumnById(id),
        getBoundCell: (session): HTMLElement | null =>
            grid.focusVisibility.getBoundFocusTarget({
                kind: 'cell',
                rowId: session.rowId,
                displayIndex: session.displayIndex,
                colId: session.colId,
            }),
        getSpanInsets: (
            session,
        ): Readonly<{ left: number; right: number; top: number; bottom: number }> | undefined => {
            const span = grid.commandPipeline
                .getSpanProjection()
                .getSpanForCell(session.displayIndex, session.colId);
            if (!span) return undefined;
            const partition = grid.columnModel.getLayoutSnapshot()[span.partition];
            const start =
                span.partition === 'center'
                    ? grid.frameCoordinator.captureViewport().scrollLeft
                    : partition.clipOffset;
            const fromStart = Math.max(0, start - span.logicalStart);
            const fromEnd = Math.max(0, span.logicalEnd - start - partition.clipWidth);
            const snapshot = grid.frameCoordinator.captureViewport();
            grid.viewportModel.update(snapshot);
            const count = grid.commandPipeline.getDisplayedRowCount();
            const bounds = spanRowBounds(span, grid.viewportModel.getRowGeometry(count));
            const logical = grid.rowRenderer.getRenderedScrollTop(
                grid.viewportModel.getVerticalScrollState(count),
            );
            const top = Math.max(0, logical - bounds.start);
            const bottom = Math.max(0, bounds.start + bounds.size - logical - snapshot.height);
            return grid.direction === 'ltr'
                ? { left: fromStart, right: fromEnd, top, bottom }
                : { left: fromEnd, right: fromStart, top, bottom };
        },
        focusRoot: (): void => grid.focusController.requestDomFocus(),
        startEditing: (cell): boolean => grid.startCellEditing(cell, 'ui'),
        nextCell: (session, direction): Readonly<CellAddress> | null => {
            const columns = getReachableLeafIds(grid.columnModel.getLayoutSnapshot()).filter((id) =>
                grid.columnModel.hasColumn(id),
            );
            const focus = grid.commandPipeline.getFocusPosition();
            let row = focus?.kind === 'cell' ? focus.displayIndex : session.displayIndex;
            let index =
                getSpanBoundaryIndex(
                    columns,
                    focus?.kind === 'cell' ? focus.colId : session.colId,
                    row,
                    direction,
                    grid.commandPipeline.getSpanProjection(),
                ) + direction;
            if (index < 0) {
                row--;
                index = columns.length - 1;
            } else if (index >= columns.length) {
                row++;
                index = 0;
            }
            return row < 0 || row >= grid.displayedRowCount || columns.length === 0
                ? null
                : { row: { displayIndex: row }, colId: columns[index] };
        },
    };
}

export function createKeyboardControllerOptions<T extends object>(
    grid: GridBootstrapHost<T>,
    getRowHeight: () => number,
    cellSelection: false | Readonly<CellSelectionOptions>,
    historyEnabled: boolean,
    fillEnabled: boolean,
    rowSelection: false | Readonly<RowSelectionOptions>,
): ConstructorParameters<typeof GridKeyboardController>[0] {
    return {
        root: grid.dom.gridRoot,
        getPosition: (): Readonly<NavigationTarget> => {
            const focus = grid.commandPipeline.getFocusPosition();
            if (focus?.kind === 'pivotResult') {
                const index = grid.commandPipeline.getPivotView()?.getDisplayIndex(focus.cell.row);
                return index === undefined
                    ? null
                    : { kind: 'cell', displayIndex: index, colId: focus.cell.column.colId };
            }
            if (focus?.kind !== 'fullWidth') return focus;
            const displayIndex = grid.commandPipeline.getFullWidthDisplayIndex(focus.row);
            const colId =
                focus.preferredColId ??
                getReachableLeafIds(grid.columnModel.getLayoutSnapshot())[0];
            return displayIndex !== undefined && colId
                ? { kind: 'cell', displayIndex, colId }
                : null;
        },
        getContext: (): Readonly<NavigationContext> => ({
            spans: grid.commandPipeline.getSpanProjection(),
            regions: grid.commandPipeline.getPinnedNavigationRegions(),
            colIds: getReachableLeafIds(grid.columnModel.getLayoutSnapshot()),
            rowCount: grid.commandPipeline.getDisplayedRowCount(),
            direction: grid.direction,
            bodyHeight: grid.dom.bodyViewport.clientHeight,
            rowHeight: getRowHeight(),
            rowGeometry: grid.viewportModel.getRowGeometry(
                grid.commandPipeline.getDisplayedRowCount(),
            ),
        }),
        getRangeContext:
            cellSelection !== false && cellSelection.mode === 'range'
                ? (): Readonly<NavigationContext> => ({
                      spans: grid.commandPipeline.getSpanProjection(),
                      colIds: getReachableLeafIds(grid.columnModel.getLayoutSnapshot()).filter(
                          (id) => grid.hasActiveContentColumn(id),
                      ),
                      rowCount: grid.displayedRowCount,
                      direction: grid.direction,
                      bodyHeight: grid.committedMetrics?.nativeHeight ?? 0,
                      rowHeight: getRowHeight(),
                      rowGeometry: grid.viewportModel.getRowGeometry(grid.displayedRowCount),
                  })
                : undefined,
        onNavigate: (target, extend): boolean =>
            grid.commandPipeline.getPivotView()
                ? grid.commandPipeline.navigatePivot(target, extend)
                : target?.kind === 'region'
                  ? !extend &&
                    grid.commandPipeline.setFocusedRegionCell(
                        target.row,
                        target.colId,
                        { focusDom: false },
                        'ui',
                    )
                  : extend && grid.commandPipeline.getFocusPosition()?.kind === 'fullWidth'
                    ? false
                    : !extend &&
                        target?.kind === 'cell' &&
                        grid.focusVisibility.getFullWidthFocusAddress(target.displayIndex)
                      ? grid.commandPipeline.setFocusedFullWidthRow(
                            { displayIndex: target.displayIndex },
                            { focusDom: false },
                            'ui',
                            target.colId,
                        )
                      : extend && target?.kind === 'cell'
                        ? grid.commandPipeline.selectCellFromUi(
                              target.displayIndex,
                              target.colId,
                              'extend',
                              false,
                              true,
                          )
                        : target?.kind === 'header'
                          ? grid.commandPipeline.setFocusedHeader(
                                target.colId,
                                { focusDom: false },
                                'ui',
                            )
                          : grid.commandPipeline.setFocusedCell(
                                target
                                    ? {
                                          row: { displayIndex: target.displayIndex },
                                          colId: target.colId,
                                      }
                                    : null,
                                { focusDom: false },
                                'ui',
                            ),
        onControlKey: (event): boolean =>
            (grid.editController?.handleActiveKey(event) ?? false) ||
            grid.focusController.handleControlKey(event) ||
            (grid.editController?.handleStartKey(event) ?? false) ||
            grid.modules.some((module) => module.handleKey?.(event) ?? false) ||
            (historyEnabled && grid.handleHistoryKey(event)) ||
            (fillEnabled && grid.handleFillKey(event)),
        onHierarchyKey: (event): boolean =>
            grid.hierarchyInputEnabled && grid.commandPipeline.handleHierarchyKey(event.key),
        onHeaderSort: (id, additive): boolean =>
            grid.headerInteractionController.activateColumn(id, additive),
        onHeaderMenu: (id): boolean => grid.focusController.requestHeaderMenu(id),
        onSelectionKey: (event, position): boolean => {
            if (position?.kind === 'region')
                return (
                    event.key === ' ' ||
                    ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a')
                );
            if (position?.kind !== 'cell' || event.altKey) return false;
            if (
                grid.commandPipeline.getFocusPosition()?.kind === 'fullWidth' &&
                event.key === ' ' &&
                !event.ctrlKey &&
                !event.metaKey &&
                rowSelection !== false
            )
                return grid.commandPipeline.toggleRowSelected(
                    { displayIndex: position.displayIndex },
                    'ui',
                );
            if (
                event.key === ' ' &&
                event.shiftKey &&
                !event.ctrlKey &&
                !event.metaKey &&
                rowSelection !== false
            )
                return grid.commandPipeline.toggleRowSelected(
                    { displayIndex: position.displayIndex },
                    'ui',
                );
            if (
                (event.ctrlKey || event.metaKey) &&
                !event.shiftKey &&
                event.key.toLowerCase() === 'a'
            ) {
                if (cellSelection !== false) {
                    if (cellSelection.mode !== 'range') return false;
                    grid.commandPipeline.selectAllCells('ui');
                    return true;
                }
                if (
                    rowSelection === false ||
                    rowSelection.mode === 'single' ||
                    !grid.supportsProcessing()
                )
                    return false;
                grid.commandPipeline.selectAllRows('filtered', 'ui');
                return true;
            }
            if (
                event.key === ' ' &&
                (event.ctrlKey || event.metaKey) &&
                !event.shiftKey &&
                cellSelection !== false &&
                cellSelection.mode === 'range' &&
                grid.hasActiveContentColumn(position.colId)
            ) {
                grid.commandPipeline.selectColumnCells(position.colId, 'ui');
                return true;
            }
            if (event.key === 'Escape' && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
                const selection = grid.commandPipeline.getActiveSelectionState();
                if (selection.ranges.length > 0) {
                    grid.commandPipeline.clearCellSelection('ui');
                    return true;
                }
                if (selection.version === 3 || selection.rowIds.length === 0) return false;
                grid.commandPipeline.clearRowSelection('ui');
                return true;
            }
            return false;
        },
    };
}

export function createSelectionControllerOptions<T extends object>(
    grid: GridBootstrapHost<T>,
    normalized: NormalizedGridOptions<T>,
    cellSelection: false | Readonly<CellSelectionOptions>,
    rowSelection: false | Readonly<RowSelectionOptions>,
): ConstructorParameters<typeof GridSelectionController>[0] {
    return {
        text: grid.text,
        root: grid.dom.gridRoot,
        getPointerRow: (event): number | undefined => {
            const viewport = grid.dom.bodyViewport;
            const y = event.clientY - viewport.getBoundingClientRect().top;
            if (y < 0 || y >= viewport.clientHeight) return undefined;
            const count = grid.commandPipeline.getDisplayedRowCount();
            grid.viewportModel.update(grid.frameCoordinator.captureViewport());
            const logical = grid.rowRenderer.getRenderedScrollTop(
                grid.viewportModel.getVerticalScrollState(count),
            );
            const geometry = grid.viewportModel.getRowGeometry(count);
            const slot = geometry.slotAt(Math.max(0, logical + y));
            return slot === null ? undefined : geometry.dataRankOf(slot);
        },
        selectOnRowClick:
            normalized.rowSelection !== false && (normalized.rowSelection.selectOnRowClick ?? true),
        cellSelectionEnabled: normalized.cellSelection !== false,
        showCheckbox: normalized.rowSelection !== false && normalized.rowSelection.showCheckbox,
        rangeEnabled:
            normalized.cellSelection !== false && normalized.cellSelection.mode === 'range',
        fill:
            normalized.fill !== false &&
            normalized.fill.showHandle &&
            cellSelection !== false &&
            cellSelection.mode === 'range'
                ? {
                      getSource: (): ReturnType<GridCommandPipeline<T>['getFillSelection']> =>
                          grid.commandPipeline.getFillSelection(),
                      getStamp: (): string => grid.commandPipeline.getFillStamp(),
                      getCell: (hit): HTMLElement | null =>
                          grid.focusVisibility.getBoundFocusTarget({
                              kind: 'cell',
                              ...hit,
                              rowId: null,
                          }),
                      onFill: (source, target): void =>
                          grid.commandPipeline.fillSelectionFromUi(source, target),
                  }
                : undefined,
        getStamp: (): string => {
            const versions = grid.commandPipeline.getVersions();
            return `${grid.commandPipeline.getRowProjectionStamp()}:${versions.layoutVersion}:${versions.selectionVersion}:${versions.focusVersion}`;
        },
        getRowKey: (index): string | undefined => grid.commandPipeline.getCellGestureRowKey(index),
        canStartRange: (hit, add): boolean =>
            Boolean(
                grid.focusVisibility.getBoundFocusTarget({
                    kind: 'cell',
                    ...hit,
                    rowId: null,
                }),
            ) && grid.commandPipeline.canStartCellRange(hit, add),
        getRangeAnchor: (
            hit,
        ): Readonly<{
            displayIndex: number;
            colId: string;
            rangeId?: string | null;
        }> => grid.commandPipeline.getCellGestureAnchor(hit),
        cancelMotion: (): void => grid.pinnedInput.cancel(),
        requestFrame: (): void => grid.scheduleRender(),
        guardDom: (operation): void => grid.commandPipeline.runDomFocus(operation),
        onDrag: (start, end, action): boolean =>
            grid.commandPipeline.selectCellFromUi(
                end.displayIndex,
                end.colId,
                action,
                false,
                false,
                { row: { displayIndex: start.displayIndex }, colId: start.colId },
            ),
        onCheckbox: (index, id, extend): boolean =>
            Boolean(
                grid.focusVisibility.getBoundFocusTarget({
                    kind: 'cell',
                    displayIndex: index,
                    colId: id,
                    rowId: null,
                }),
            ) &&
            grid.commandPipeline.selectRowFromUi(index, id, extend ? 'extend' : 'toggle', false),
        onSelectionCell: (index, id, extend): boolean =>
            Boolean(
                grid.focusVisibility.getBoundFocusTarget({
                    kind: 'cell',
                    displayIndex: index,
                    colId: id,
                    rowId: null,
                }),
            ) && grid.commandPipeline.selectRowFromUi(index, id, extend ? 'extend' : 'toggle'),
        onHeaderCheckbox: (): void => grid.commandPipeline.toggleFilteredRowSelection(),
        onRowClick: (index, id, action): boolean => {
            if (grid.commandPipeline.getPivotView())
                return grid.commandPipeline.selectCellFromUi(
                    index,
                    id,
                    action === 'toggle' ? 'add' : action,
                );
            const span = grid.commandPipeline.getSpanProjection().getSpanForCell(index, id);
            if (
                !grid.focusVisibility.getBoundFocusTarget({
                    kind: 'cell',
                    displayIndex: span?.displayIndex ?? index,
                    colId: span?.anchor.colId ?? id,
                    rowId: null,
                })
            )
                return false;
            if (
                action === 'toggle' &&
                cellSelection !== false &&
                cellSelection.mode === 'range' &&
                grid.columnModel.hasColumn(id) &&
                !grid.commandPipeline.canAddCellRange()
            )
                return false;
            return cellSelection !== false && grid.columnModel.hasColumn(id)
                ? grid.commandPipeline.selectCellFromUi(
                      index,
                      id,
                      action === 'toggle' ? 'add' : action,
                      rowSelection !== false && (rowSelection.selectOnRowClick ?? true),
                  )
                : rowSelection !== false && (rowSelection.selectOnRowClick ?? true)
                  ? grid.commandPipeline.selectRowFromUi(index, id, action)
                  : false;
        },
    };
}

export function createRenderPipelineOptions<T extends object>(
    grid: GridBootstrapHost<T>,
    normalized: NormalizedGridOptions<T>,
): ConstructorParameters<typeof GridRenderPipeline<T>>[0] {
    return {
        dom: grid.dom,
        columns: grid.columnModel,
        viewport: grid.viewportModel,
        surfaces: grid.surfaceCoordinator,
        pool: grid.rowPool,
        rows: grid.rowRenderer,
        renderPinnedRows: (
            range,
        ): readonly Readonly<import('../rendering/RowRenderer').RowRenderResult>[] | undefined =>
            grid.frameCoordinator.renderPinnedRows(range),
        paintPinnedFocus: (position, version): void =>
            grid.pinnedRowsRenderer?.paintFocus(position, version),
        headers: grid.headerRenderer,
        groups: grid.groupHeaderRenderer,
        headerRowCount: grid.headerRowCount,
        commands: grid.commandPipeline,
        state: grid.stateModel,
        focus: grid.focusController,
        edit: grid.editController,
        selection: grid.selectionController,
        menu: grid.columnMenuController,
        bodyMenu: grid.bodyMenuController,
        modules: grid.modules,
        rowSelectionEnabled: grid.rowSelectionOptions !== false,
        cellSelectionEnabled: grid.cellSelectionEnabled,
        getCheckboxColumnId: (): string | null => grid.focusVisibility.getCheckboxColumnId(),
        getBoundFocusTarget: (position): HTMLElement | null =>
            grid.focusVisibility.getBoundFocusTarget(position),
        getFullWidthRows: normalized.getFullWidth
            ? (range): ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>> | undefined =>
                  grid.frameCoordinator.prepareFullWidthRows(range)
            : undefined,
        getDetailRows: normalized.detail
            ? (): ReturnType<GridDetailRowsController<T>['getDetailRows']> | undefined =>
                  grid.frameCoordinator.prepareDetailContentRows()
            : undefined,
        detailEnabled: normalized.detail !== undefined,
        getMasterRows: normalized.detail
            ? (): ReturnType<GridDetailRowsController<T>['getMasterRows']> | undefined =>
                  grid.detailRows?.getMasterRows()
            : undefined,
        onDetailFocusRetiring: (index): void => grid.detailCommands?.returnDetailFocus(index),
    };
}

/** Initial state restore intent and the hierarchy runtime it selects. Creates no grid resources. */
export interface InitialGridRestore<T extends object> {
    readonly initialState: ReturnType<typeof splitGridStateInput> | undefined;
    readonly configuredHierarchy: Readonly<NormalizedHierarchyOptions<T>>;
    readonly stagedConstructorRestore: boolean;
    readonly hierarchy: Readonly<NormalizedHierarchyOptions<T>>;
}

export function prepareInitialRestore<T extends object>(
    options: Readonly<GridOptions<T>>,
    normalized: NormalizedGridOptions<T>,
    columnModel: ColumnModel<T>,
    detailEnabled: boolean,
): InitialGridRestore<T> {
    const initialState = options.initialState
        ? structuredClone(
              splitGridStateInput(
                  normalized.rowMode === 'serverSide'
                      ? snapshotGridRestoreIntent(options.initialState)
                      : options.initialState,
                  undefined,
                  normalized.getFullWidth !== undefined,
                  detailEnabled,
                  true,
                  true,
                  (normalized.rowMode === 'client' || normalized.rowMode === 'serverSide') &&
                      normalized.hierarchy?.treeData === undefined,
              ),
          )
        : undefined;
    const configuredHierarchy = normalizeHierarchyOptions(
        normalized.hierarchy,
        columnModel,
        normalized.rowMode,
        normalized.rowIdentity,
    );
    const stagedConstructorRestore =
        normalized.rowMode === 'serverSide' && initialState?.pivot?.enabled === true;
    let hierarchy = configuredHierarchy;
    if (initialState?.hierarchy && !stagedConstructorRestore) {
        if (initialState.hierarchy.mode === 'flat') hierarchy = FLAT_HIERARCHY_STATE;
        else {
            const restored = prepareHierarchyRestore(
                initialState.hierarchy,
                {
                    columns: columnModel,
                    rowMode: normalized.rowMode,
                    identity: normalized.rowIdentity,
                    runtime: configuredHierarchy,
                },
                configuredHierarchy.mode === 'flat'
                    ? undefined
                    : { [configuredHierarchy.mode]: configuredHierarchy },
            );
            hierarchy = Object.freeze({ ...restored.runtime, state: restored.state });
        }
    }
    return { initialState, configuredHierarchy, stagedConstructorRestore, hierarchy };
}

/** Row identity owned by the grid: UUID/epoch sources from the owning document and eager preparation. */
export interface GridRowIdentity<T extends object> {
    readonly identityModel: RowIdentityModel<T>;
    readonly identityRequired: boolean;
    readonly identityEager: boolean;
    readonly createUUID: () => string;
}

export function createRowIdentity<T extends object>(
    container: HTMLElement,
    normalized: NormalizedGridOptions<T>,
    currentRowModel: OwnedRowModel<T>,
): GridRowIdentity<T> {
    const owningCrypto = container.ownerDocument.defaultView?.crypto;
    const createUUID = (): string => {
        if (!owningCrypto?.randomUUID)
            throw new Error('UUID generation is unavailable in this environment');
        return owningCrypto.randomUUID();
    };
    const identityRequired =
        normalized.rowSelection !== false || normalized.cellSelection !== false;
    const identityModel = new RowIdentityModel(currentRowModel, normalized.rowIdentity, {
        deferSourceRevision: true,
        required: identityRequired,
        createUUID,
        createEpoch: (): string => {
            if (!owningCrypto) throw new Error('Cryptographic row identity epochs are unavailable');
            return Array.from(owningCrypto.getRandomValues(new Uint32Array(4)), (value) =>
                value.toString(16).padStart(8, '0'),
            ).join('');
        },
    });
    // Row-ID lookups (detail, height resets, full-width) would otherwise build the reverse index
    // inside the first user command; pay for it once at construction instead.
    const identityEager =
        identityRequired ||
        (normalized.rowIdentity !== null &&
            (normalized.variableRowHeights !== false ||
                normalized.getFullWidth !== undefined ||
                normalized.detail !== undefined));
    if (identityEager) identityModel.prepareClient();
    return { identityModel, identityRequired, identityEager, createUUID };
}
