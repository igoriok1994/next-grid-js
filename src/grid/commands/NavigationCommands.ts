import type { CommandTransactions } from './CommandTransactions';
import type { PinnedRowCommands } from './PinnedRowCommands';
import type { CellSpanCommands } from './CellSpanCommands';
import type { HierarchyCommands } from './HierarchyCommands';
import type { PivotCommands } from './PivotCommands';
import type { ViewportCommands } from './ViewportCommands';
import type { ColumnCommands } from './ColumnCommands';
import type { SelectionCommands } from './SelectionCommands';
import type { GridCommandPipeline } from '../GridCommandPipeline';
import { assertRowAddress } from './GridCommandSupport.ts';
import type { ColumnLayoutSnapshot } from '../../model/ColumnLayout.ts';
import { type SpanProjection } from '../../model/SpanIndex.ts';
import { ClientSideRowModel, type ClientDisplayView } from '../../model/RowModel.ts';
import type { OwnedRowModel } from '../../model/RowModel.ts';
import { RowIdentityModel, RowIdentityError } from '../../model/RowIdentityModel.ts';
import { type FocusChange, type FocusRowProjection } from '../../model/FocusModel.ts';
import { resolveNearestLeaf, getReachableLeafIds } from '../../model/GridNavigation.ts';
import { prepareFocusReconciliation, reconciliationColumns } from '../SelectionReconciliation.ts';
import type { GridEventSource, CellAddress, FocusPosition, FocusOptions } from '../../types.ts';
import type { PivotResultView } from '../../data/pivot/PivotResultView';
import type { PinnedRowRegion } from '../../types/layout';
import {
    snapshotPinnedRegionAddress,
    type PinnedRegionAddress,
} from '../../model/PinnedRegionAddress.ts';
import { isPinnedRowReachable } from '../../rendering/PinnedRowsWindow.ts';
import type { HierarchyAddressView } from '../../data/hierarchy/HierarchyView';
import {
    projectHierarchyFocusRow,
    prepareHierarchyFocusParticipant,
} from './GridHierarchyCommands.ts';
import type { DisplayCellAddress, HierarchyNodeKey } from '../../types';
import type { PreparedPresentation } from '../GridCommandContext';
import { normalizeFocusOptions } from './GridCommandSupport.ts';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by NavigationCommands; the pipeline remains their owner. */
export interface NavigationCommandsHost<T extends object> {
    readonly acceptInteractionSource: SelectionCommands<T>['acceptInteractionSource'];
    readonly assertCanMutate: Pipeline<T>['assertCanMutate'];
    readonly assertVisibleColumn: ViewportCommands<T>['assertVisibleColumn'];
    readonly canRetainIdentity: Pipeline<T>['canRetainIdentity'];
    readonly captureDisplayedRowCount: ColumnCommands<T>['captureDisplayedRowCount'];
    cellAnchor: Pipeline<T>['cellAnchor'];
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly createInteractionEvents: CommandTransactions<T>['createInteractionEvents'];
    readonly editCommands: Pipeline<T>['editCommands'];
    readonly editModel: Pipeline<T>['editModel'];
    readonly emitEvents: CommandTransactions<T>['emitEvents'];
    readonly emitMutation: CommandTransactions<T>['emitMutation'];
    readonly emitValueError: Pipeline<T>['emitValueError'];
    eventDispatchDepth: Pipeline<T>['eventDispatchDepth'];
    readonly focusModel: Pipeline<T>['focusModel'];
    readonly getHierarchyView: HierarchyCommands<T>['getHierarchyView'];
    readonly getIdentityModel: Pipeline<T>['getIdentityModel'];
    readonly getPinnedRegionRank: PinnedRowCommands<T>['getPinnedRegionRank'];
    readonly getPinnedRowsSnapshot: PinnedRowCommands<T>['getPinnedRowsSnapshot'];
    readonly getPivotView: PivotCommands<T>['getPivotView'];
    readonly getSpanProjection: CellSpanCommands<T>['getSpanProjection'];
    readonly getState: Pipeline<T>['getState'];
    readonly hierarchy: Pipeline<T>['hierarchy'];
    readonly hierarchyContentPresentation: HierarchyCommands<T>['hierarchyContentPresentation'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly identityModel: Pipeline<T>['identityModel'];
    readonly modelVersion: Pipeline<T>['modelVersion'];
    readonly pivotCellAt: PivotCommands<T>['pivotCellAt'];
    readonly prepareInteractionSource: SelectionCommands<T>['prepareInteractionSource'];
    readonly requestVisibility: ViewportCommands<T>['requestVisibility'];
    readonly resolveRowAddress: Pipeline<T>['resolveRowAddress'];
    readonly retainSelectedIdentities: SelectionCommands<T>['retainSelectedIdentities'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly rowModelRevision: Pipeline<T>['rowModelRevision'];
    readonly runDatasourceCallback: Pipeline<T>['runDatasourceCallback'];
    readonly runDomFocus: Pipeline<T>['runDomFocus'];
    readonly runValueProcessing: Pipeline<T>['runValueProcessing'];
    readonly selectionModel: Pipeline<T>['selectionModel'];
    readonly setFocusedPivotCell: PivotCommands<T>['setFocusedPivotCell'];
    transactionVersion: Pipeline<T>['transactionVersion'];
    readonly withIdentityErrors: Pipeline<T>['withIdentityErrors'];
}

/** Logical focus and movement for cell, header, full-width, region and hierarchy addresses, including focus reconciliation across projections. Visibility requests use the shared viewport path. */
export class NavigationCommands<T extends object> {
    private readonly host: NavigationCommandsHost<T>;
    focusRowModelRevision = -1;
    private focusDataVersion = -1;
    /** Set while `probeFocus` runs: `commitFocus` records the position instead of committing. */
    private probe: { focus: Readonly<FocusPosition> | undefined } | null = null;
    private focusMappingVersion = -1;
    focusHierarchy: HierarchyAddressView<T> | null = null;
    focusAddress: Readonly<{
        focus: Readonly<FocusPosition>;
        key: Readonly<HierarchyNodeKey>;
    }> | null = null;

    constructor(host: NavigationCommandsHost<T>) {
        this.host = host;
    }

    prepareFocusReconcile(
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        count: number,
        source: GridEventSource,
        view?: Readonly<ClientDisplayView>,
        page?: Readonly<{ windowStart: number; windowLength: number }>,
        presentation?: Readonly<PreparedPresentation<T>>,
    ): Readonly<FocusChange> | null {
        const current = this.getFocusPosition();
        if (!current) return null;
        if (current.kind === 'region')
            return this.prepareRegionFocusReconcile(
                layout,
                count,
                presentation,
                rows,
                presentation
                    ? presentation.heightHierarchy
                    : (this.host.getHierarchyView() ?? undefined),
            );
        if (this.host.hierarchy && rows === this.host.rowModel && !view && !page)
            return this.prepareHierarchyFocusReconcile(
                this.host.getHierarchyView()!,
                layout,
                presentation,
            );
        if (current.kind === 'fullWidth' && presentation?.fullWidth)
            return this.prepareContentFocus(current, presentation, rows, identity, view, page);
        const replacement = identity !== this.host.identityModel;
        const synthetic = current.kind === 'cell' && Boolean(current.node);
        const change = prepareFocusReconciliation({
            model: this.host.focusModel,
            current,
            rows,
            previousRows: this.host.rowModel,
            identity,
            replacement,
            retainIdentity:
                !synthetic && replacement ? this.host.canRetainIdentity(identity) : true,
            projectionCurrent:
                current.kind === 'cell' &&
                !current.node &&
                rows === this.host.rowModel &&
                !replacement &&
                !view &&
                !page &&
                current.displayIndex < count &&
                this.isFocusProjectionCurrent(),
            layout,
            previousLayout: this.host.columnModel.getLayoutSnapshot(),
            count,
            view,
            page,
            runIdentity: <R>(work: () => R): R => this.host.withIdentityErrors(source, work),
        });
        const focus = change ? change.focus : current;
        return focus?.kind === 'cell' && presentation?.fullWidth?.has(focus.displayIndex)
            ? this.prepareContentFocus(focus, presentation, rows, identity, view, page)
            : change;
    }

    prepareContentFocus(
        focus: NonNullable<FocusPosition>,
        presentation: Readonly<PreparedPresentation<T>>,
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
        view?: Readonly<ClientDisplayView>,
        page?: Readonly<{ windowStart: number; windowLength: number }>,
        onlyFullWidth = false,
    ): Readonly<FocusChange> | null {
        if (focus.kind === 'pivotResult') return this.host.focusModel.prepareFocus(null);
        if (focus.kind === 'region') {
            const snapshot = presentation.pinnedRows?.snapshot ?? this.host.getPinnedRowsSnapshot();
            const rank = this.host.getPinnedRegionRank(
                focus.row,
                snapshot,
                presentation.pinnedBudget ?? this.host.hooks.getPinnedBudget?.(),
            );
            return this.host.focusModel.prepareFocus(
                rank !== undefined && getReachableLeafIds(presentation.layout).includes(focus.colId)
                    ? {
                          kind: 'region',
                          row: snapshot![focus.row.region].rows[rank].address,
                          colId: focus.colId,
                      }
                    : null,
            );
        }
        return this.host.runDatasourceCallback(() => {
            if (presentation.heightSourceTransition?.kind === 'empty')
                return this.host.focusModel.prepareFocus(null);
            const columns = this.getReconciliationColumns(presentation.layout);
            const preferred = focus.kind === 'fullWidth' ? focus.preferredColId : focus.colId;
            const colId =
                preferred === null
                    ? columns[0]
                    : resolveNearestLeaf(
                          preferred,
                          columns,
                          this.getReconciliationColumns(this.host.columnModel.getLayoutSnapshot()),
                      );
            if (!colId || focus.kind === 'header') return this.host.focusModel.prepareFocus(null);
            let index: number | undefined;
            if (focus.kind === 'cell') index = focus.displayIndex;
            else {
                const row = focus.row;
                if (row.kind === 'node')
                    index = presentation.heightHierarchy?.getNodeDisplayIndex(row.key);
                else {
                    const sourceIndex =
                        row.kind === 'source'
                            ? !identity.isStable() && row.dataEpoch === identity.getDataEpoch()
                                ? row.sourceIndex
                                : undefined
                            : identity.getSourceIndexById(row.rowId);
                    if (sourceIndex !== undefined) {
                        if (view) {
                            const rank = view.mapping?.indexOf(sourceIndex) ?? sourceIndex;
                            if (
                                rank >= view.windowStart &&
                                rank < view.windowStart + view.windowLength
                            )
                                index = rank - view.windowStart;
                        } else if (page && rows instanceof ClientSideRowModel)
                            index = rows.getDisplayIndexInWindow(
                                sourceIndex,
                                page.windowStart,
                                page.windowLength,
                            );
                        else
                            index = presentation.heightHierarchy
                                ? presentation.heightHierarchy.getSourceDisplayIndex(sourceIndex)
                                : rows.getDisplayIndex(sourceIndex);
                    }
                }
            }
            if (index === undefined || index >= presentation.rowCount)
                return this.host.focusModel.prepareFocus(null);
            const params = presentation.getHeightRow?.(index);
            if (!params) return this.host.focusModel.prepareFocus(null);
            const rowId = identity.getRowId(params.sourceIndex, params.data);
            if (!presentation.fullWidth?.has(index) && onlyFullWidth)
                return this.host.focusModel.prepareFocus(null);
            if (!presentation.fullWidth?.has(index))
                return this.host.focusModel.prepareFocus({
                    kind: 'cell',
                    displayIndex: index,
                    colId,
                    rowId: rowId ?? null,
                });
            const nodeKey = presentation.heightHierarchy?.getDisplayNodeKey(index);
            const row =
                nodeKey?.kind === 'data'
                    ? Object.freeze({ kind: 'node' as const, key: nodeKey })
                    : nodeKey?.kind === 'branch' && nodeKey.mode === 'tree'
                      ? Object.freeze({
                            kind: 'node' as const,
                            key: Object.freeze({ ...nodeKey, kind: 'branch' as const }),
                        })
                      : identity.isStable() && rowId !== undefined
                        ? Object.freeze({ rowId })
                        : Object.freeze({
                              kind: 'source' as const,
                              sourceIndex: params.sourceIndex,
                              dataEpoch: identity.getDataEpoch(),
                          });
            return this.host.focusModel.prepareFocus({
                kind: 'fullWidth',
                row,
                preferredColId: preferred === null ? null : colId,
            });
        });
    }

    getReconciliationColumns(layout: Readonly<ColumnLayoutSnapshot<T>>): readonly string[] {
        return reconciliationColumns(layout);
    }

    commitReconciledFocus(change: Readonly<FocusChange> | null): void {
        if (change) {
            this.host.focusModel.commitPrepared(change);
            this.host.cellAnchor = null;
        }
        this.stampFocusProjection(this.getFocusPosition());
    }

    getFocusPosition(): Readonly<FocusPosition> {
        return this.host.focusModel.getCommittedFocus();
    }

    hierarchyFocusRow(
        view: HierarchyAddressView<T>,
        index: number,
    ): Readonly<FocusRowProjection> | null {
        return projectHierarchyFocusRow(view, index);
    }

    prepareHierarchyFocusReconcile(
        view: HierarchyAddressView<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        presentation?: Readonly<PreparedPresentation<T>>,
    ): Readonly<FocusChange> | null {
        const focus = this.getFocusPosition();
        if (!focus) return null;
        if (focus.kind === 'region')
            return this.prepareRegionFocusReconcile(
                layout,
                view.getCounts().pageNodes,
                presentation,
                view.getSourceModel(),
                view,
            );
        const content = presentation ?? this.host.hierarchyContentPresentation(view, layout);
        if (focus.kind === 'fullWidth' && content?.fullWidth)
            return this.prepareContentFocus(
                focus,
                content,
                view.getSourceModel(),
                view.getIdentity(),
            );
        const change = prepareHierarchyFocusParticipant({
            model: this.host.focusModel,
            focus,
            view,
            layout,
            previousLayout: this.host.columnModel.getLayoutSnapshot(),
            previousHierarchy: this.host.hierarchy,
            previousRows: this.host.rowModel,
            focusAddress: this.focusAddress,
            getAcceptedIdentity: (): RowIdentityModel<T> => this.host.getIdentityModel(),
            runValue: <R>(work: () => R): R => this.host.runValueProcessing(work),
        });
        const next = change ? change.focus : focus;
        return next?.kind === 'cell' && content?.fullWidth?.has(next.displayIndex)
            ? this.prepareContentFocus(next, content, view.getSourceModel(), view.getIdentity())
            : change;
    }

    prepareRegionFocusReconcile(
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        count: number,
        presentation?: Readonly<PreparedPresentation<T>>,
        rows = this.host.rowModel,
        hierarchy?: HierarchyAddressView<T>,
        pivot?: PivotResultView,
    ): Readonly<FocusChange> | null {
        const focus = this.getFocusPosition();
        if (focus?.kind !== 'region') return null;
        const snapshot = presentation?.pinnedRows?.snapshot ?? this.host.getPinnedRowsSnapshot();
        const budget = presentation?.pinnedBudget ?? this.host.hooks.getPinnedBudget?.();
        const rank = this.host.getPinnedRegionRank(focus.row, snapshot, budget);
        const columns = getReachableLeafIds(layout);
        const retained =
            rank !== undefined && columns.includes(focus.colId)
                ? snapshot![focus.row.region].rows[rank].address
                : null;
        if (pivot && !retained) {
            const colId = resolveNearestLeaf(focus.colId, columns);
            const cell = colId === undefined ? undefined : this.host.pivotCellAt(0, colId);
            return this.host.focusModel.prepareFocus(cell ? { kind: 'pivotResult', cell } : null);
        }
        const fallback: Readonly<FocusRowProjection> | null =
            retained || count === 0
                ? null
                : hierarchy
                  ? this.hierarchyFocusRow(hierarchy, 0)
                  : { displayIndex: 0, rowId: null };
        const change = this.host.focusModel.prepareReconcile({
            rowCount: count,
            colIds: columns,
            previousColIds: getReachableLeafIds(this.host.columnModel.getLayoutSnapshot()),
            row: fallback,
            regionRow: retained,
        });
        const next = change?.focus;
        return next?.kind === 'cell' && presentation?.fullWidth?.has(next.displayIndex)
            ? this.prepareContentFocus(
                  next,
                  presentation,
                  rows,
                  hierarchy?.getIdentity() ?? this.host.getIdentityModel(),
              )
            : change;
    }

    isFocusProjectionCurrent(): boolean {
        const focus = this.getFocusPosition();
        return (
            (focus?.kind !== 'cell' && focus?.kind !== 'fullWidth') ||
            (this.focusRowModelRevision === this.host.rowModelRevision &&
                this.focusDataVersion === this.host.rowModel.getDataVersion() &&
                this.focusMappingVersion === this.host.rowModel.getMappingVersion() &&
                this.focusHierarchy === this.host.hierarchy)
        );
    }

    getFullWidthDisplayIndex(
        row: Readonly<import('../../types/layout').RealRowAddress>,
    ): number | undefined {
        const hierarchy = this.host.getHierarchyView();
        if (row.kind === 'node') return hierarchy?.getNodeDisplayIndex(row.key);
        const identity = hierarchy?.getIdentity() ?? this.host.getIdentityModel();
        const sourceIndex =
            row.kind === 'source'
                ? row.dataEpoch === identity.getDataEpoch()
                    ? row.sourceIndex
                    : undefined
                : identity.getSourceIndexById(row.rowId);
        if (sourceIndex === undefined) return undefined;
        return hierarchy
            ? hierarchy.getSourceDisplayIndex(sourceIndex)
            : this.host.rowModel.getDisplayIndex(sourceIndex);
    }

    setFocusedFullWidthRow(
        row: Readonly<import('../../types/layout').DisplayNodeOrRowAddress>,
        options: Readonly<FocusOptions> = {},
        source: GridEventSource = 'api',
        preferredColId?: string | null,
    ): boolean {
        this.host.assertCanMutate();
        const normalized = normalizeFocusOptions(options);
        if (!row || typeof row !== 'object' || Array.isArray(row))
            throw new Error('Full-width focus requires a row address');
        const index =
            'key' in row
                ? this.host.getHierarchyView()?.getNodeDisplayIndex(row.key)
                : this.host.resolveRowAddress(row, true);
        if (index === undefined) return false;
        const address = this.host.runValueProcessing(() =>
            this.host.hooks.getFullWidthAddress?.(index),
        );
        if (!address) return false;
        const previous = this.getFocusPosition();
        return this.commitFocus(
            {
                kind: 'fullWidth',
                row: address,
                preferredColId:
                    preferredColId === undefined
                        ? previous?.kind === 'fullWidth'
                            ? previous.preferredColId
                            : previous?.kind === 'pivotResult'
                              ? null
                              : (previous?.colId ?? null)
                        : preferredColId,
            },
            normalized,
            source,
        );
    }

    setFocusedCell(
        cell: Readonly<CellAddress> | null,
        options: Readonly<FocusOptions> = {},
        source: GridEventSource = 'api',
    ): boolean {
        if (this.host.getPivotView())
            return cell === null ? this.host.setFocusedPivotCell(null, options, source) : false;
        if (this.host.hierarchy) return this.setFocusedDisplayCell(cell, options, source);
        this.host.assertCanMutate();
        const normalized = normalizeFocusOptions(options);
        if (cell === null) return this.commitFocus(null, normalized, source);
        if (
            typeof cell !== 'object' ||
            Array.isArray(cell) ||
            Object.keys(cell).some((key) => key !== 'row' && key !== 'colId')
        )
            throw new Error('Cell address must contain only row and colId');
        this.host.assertVisibleColumn(cell.colId);
        const displayIndex = this.host.resolveRowAddress(cell.row, true);
        if (displayIndex === undefined) return false;
        if (
            this.host.hooks.getFullWidthAddress &&
            this.host.runValueProcessing(() => this.host.hooks.getFullWidthAddress!(displayIndex))
        )
            return false;
        let rowId: string | null;
        try {
            rowId = this.host.runValueProcessing(() => {
                const index = this.host.rowModel.getSourceIndex(displayIndex)!;
                const data = this.host.rowModel.getSourceRow(index);
                if (data === undefined) return null;
                return this.host.getIdentityModel().hasExplicitIdentity()
                    ? (this.host.getIdentityModel().getRowId(index, data) ?? null)
                    : String(index);
            });
        } catch (error) {
            if (error instanceof RowIdentityError) this.host.emitValueError(error, source);
            throw error;
        }
        return this.commitFocus(
            { kind: 'cell', displayIndex, rowId, colId: cell.colId },
            normalized,
            source,
        );
    }

    setFocusedDisplayCell(
        cell: Readonly<DisplayCellAddress> | null,
        options: Readonly<FocusOptions> = {},
        source: GridEventSource = 'api',
    ): boolean {
        this.host.assertCanMutate();
        const normalized = normalizeFocusOptions(options);
        if (cell === null) return this.commitFocus(null, normalized, source);
        if (
            typeof cell !== 'object' ||
            Array.isArray(cell) ||
            Object.keys(cell).some((key) => key !== 'row' && key !== 'colId') ||
            !cell.row ||
            typeof cell.row !== 'object' ||
            Array.isArray(cell.row)
        )
            throw new Error('Display cell requires only a row address and colId');
        this.host.assertVisibleColumn(cell.colId);
        const row = cell.row;
        const hierarchy = this.host.getHierarchyView();
        if (!hierarchy) {
            if ('kind' in row) throw new Error('Structural focus requires active hierarchy');
            return this.setFocusedCell({ row, colId: cell.colId }, options, source);
        }
        let index: number | undefined;
        if ('kind' in row) {
            if (
                row.kind !== 'node' ||
                Object.keys(row).some((key) => key !== 'kind' && key !== 'key')
            )
                throw new Error('Structural focus requires a node address');
            index = this.host.runValueProcessing(() => hierarchy.getNodeDisplayIndex(row.key));
        } else {
            assertRowAddress(row);
            index =
                row.rowId === undefined
                    ? hierarchy.getDisplayRow(row.displayIndex)
                        ? row.displayIndex
                        : undefined
                    : this.host.resolveRowAddress(row);
        }
        if (index === undefined) return false;
        if (
            this.host.hooks.getFullWidthAddress &&
            this.host.runValueProcessing(() => this.host.hooks.getFullWidthAddress!(index))
        )
            return false;
        const projection = this.hierarchyFocusRow(hierarchy, index);
        return (
            projection !== null &&
            this.commitFocus({ kind: 'cell', colId: cell.colId, ...projection }, normalized, source)
        );
    }

    setFocusedHeader(
        colId: string,
        options: Readonly<FocusOptions> = {},
        source: GridEventSource = 'api',
    ): boolean {
        this.host.assertCanMutate();
        const normalized = normalizeFocusOptions(options);
        this.host.assertVisibleColumn(colId);
        return this.commitFocus({ kind: 'header', colId }, normalized, source);
    }

    /**
     * Runs a focus command without committing it and returns the position it would commit, or
     * undefined when it would not focus anything. Nothing is mutated, scrolled or emitted.
     */
    probeFocus(run: () => unknown): Readonly<FocusPosition> | undefined {
        if (this.probe) throw new Error('Focus probes cannot nest');
        const probe: { focus: Readonly<FocusPosition> | undefined } = { focus: undefined };
        this.probe = probe;
        try {
            run();
        } finally {
            this.probe = null;
        }
        return probe.focus;
    }

    commitFocus(
        focus: Readonly<FocusPosition>,
        options: Required<FocusOptions>,
        source: GridEventSource,
    ): boolean {
        if (focus?.kind === 'cell') {
            focus = this.normalizeSpanFocus(focus, this.host.getSpanProjection());
        }
        if (this.probe) {
            this.probe.focus =
                focus && this.host.hooks.canFocus?.(focus)
                    ? Object.freeze({ ...focus })
                    : undefined;
            return true;
        }
        const pending =
            focus?.kind === 'region' ? null : this.host.prepareInteractionSource(source);
        const change = this.host.focusModel.prepareFocus(focus);
        if (focus) {
            if (!this.host.hooks.canFocus) throw new Error('Grid focus bridge is not configured');
            if (!this.host.hooks.canFocus(focus)) return false;
            if (
                options.ensureVisible &&
                !this.host.requestVisibility({
                    colId:
                        focus.kind === 'fullWidth'
                            ? undefined
                            : focus.kind === 'pivotResult'
                              ? focus.cell.column.colId
                              : focus.colId,
                    displayIndex:
                        focus.kind === 'pivotResult'
                            ? this.host.getPivotView()?.getDisplayIndex(focus.cell.row)
                            : focus.kind === 'fullWidth'
                              ? this.getFullWidthDisplayIndex(focus.row)
                              : focus.kind === 'cell'
                                ? focus.displayIndex
                                : undefined,
                    header: focus.kind === 'header' || focus.kind === 'region',
                    alignment: 'nearest',
                })
            )
                return false;
        }
        if (pending) {
            pending.assertCanCommit();
            if (pending.selection) pending.model!.assertCanCommit(pending.selection);
            if (change) this.host.focusModel.assertCanCommit(change);
            const previousState = this.host.getState();
            this.host.acceptInteractionSource(pending);
            if (pending.selection) pending.model!.commitPrepared(pending.selection);
            if (change) this.host.focusModel.commitPrepared(change);
            this.host.retainSelectedIdentities();
            this.stampFocusProjection(focus);
            this.host.cellAnchor = null;
            const transactionVersion = ++this.host.transactionVersion;
            this.host.hooks.scheduleRender();
            if (options.focusDom && this.host.hooks.focusDom)
                this.host.runDomFocus(this.host.hooks.focusDom);
            this.host.emitMutation({
                source,
                change: null,
                columns: null,
                previousState,
                rowMutation: false,
                presentation: undefined,
                selection: pending.selection,
                focus: change,
                committedVersion: transactionVersion,
            });
            return true;
        }
        if (change) {
            this.host.focusModel.commitPrepared(change);
            this.host.transactionVersion++;
            this.host.hooks.scheduleRender();
        }
        const previousEdit =
            change && !this.host.editCommands.isEditedFocus(focus)
                ? this.host.editModel?.stop()
                : null;
        this.stampFocusProjection(focus);
        this.host.cellAnchor = null;
        if (options.focusDom && this.host.hooks.focusDom) {
            // Native focus handlers run synchronously and must obey the same transaction guard.
            this.host.eventDispatchDepth++;
            try {
                this.host.hooks.focusDom();
            } finally {
                this.host.eventDispatchDepth--;
            }
        }
        if (change)
            this.host.emitEvents([
                ...(previousEdit
                    ? [this.host.editCommands.createEditEvent(previousEdit, 'focusChange', source)]
                    : []),
                Object.freeze({
                    type: 'focusChanged',
                    source,
                    state: this.host.getState(),
                    transactionVersion: this.host.transactionVersion,
                    modelVersion: this.host.modelVersion,
                    layoutVersion: this.host.columnModel.getLayoutSnapshot().layoutVersion,
                    focusVersion: this.host.focusModel.getVersion(),
                    selectionVersion: this.host.selectionModel?.getVersion() ?? 0,
                    focus: change.focus,
                    previousFocus: change.previousFocus,
                }),
            ]);
        return true;
    }

    stampFocusProjection(focus: Readonly<FocusPosition>): void {
        if (focus?.kind !== 'cell' || !this.host.hierarchy) this.focusAddress = null;
        else {
            const current = this.getFocusPosition();
            const hierarchy = this.host.getHierarchyView();
            if (this.focusAddress?.focus !== current || this.focusHierarchy !== hierarchy) {
                const key = focus.node?.key ?? hierarchy?.getDisplayNodeKey(focus.displayIndex);
                this.focusAddress = key ? Object.freeze({ focus: current, key }) : null;
            }
        }
        this.focusRowModelRevision =
            focus?.kind === 'cell' || focus?.kind === 'fullWidth' ? this.host.rowModelRevision : -1;
        this.focusDataVersion = this.host.rowModel.getDataVersion();
        this.focusMappingVersion = this.host.rowModel.getMappingVersion();
        this.focusHierarchy =
            focus?.kind === 'cell' || focus?.kind === 'fullWidth' ? this.host.hierarchy : null;
    }

    resolveRowId(id: string): number | undefined {
        this.host.assertCanMutate();
        const hierarchy = this.host.getHierarchyView();
        const identity = hierarchy?.getIdentity() ?? this.host.getIdentityModel();
        try {
            return this.host.runValueProcessing(() => {
                if (!hierarchy) return identity.getDisplayIndexById(id);
                const index = identity.getSourceIndexById(id);
                return index === undefined ? undefined : hierarchy.getSourceDisplayIndex(index);
            });
        } catch (error) {
            if (error instanceof RowIdentityError) this.host.emitValueError(error);
            throw error;
        }
    }

    reconcilePinnedRegionFocus(): void {
        if (this.getFocusPosition()?.kind !== 'region') return;
        const previousState = this.host.getState();
        const count = this.host.captureDisplayedRowCount();
        const view = this.host.getHierarchyView() ?? undefined;
        const change = this.host.runDatasourceCallback(() =>
            this.prepareRegionFocusReconcile(
                this.host.columnModel.getLayoutSnapshot(),
                count,
                undefined,
                this.host.rowModel,
                view,
                this.host.getPivotView() ?? undefined,
            ),
        );
        if (!change) return;
        this.commitReconciledFocus(change);
        this.host.transactionVersion++;
        this.host.emitEvents(this.host.createInteractionEvents('api', null, change, previousState));
    }

    getPinnedNavigationRegions():
        | Readonly<{ top: readonly PinnedRegionAddress[]; bottom: readonly PinnedRegionAddress[] }>
        | undefined {
        const snapshot = this.host.getPinnedRowsSnapshot();
        const budget = this.host.hooks.getPinnedBudget?.();
        if (!snapshot || !budget) return undefined;
        const rows = (region: PinnedRowRegion): readonly PinnedRegionAddress[] =>
            snapshot[region].rows
                .filter((_, rank) =>
                    isPinnedRowReachable(
                        snapshot[region].geometry,
                        rank,
                        region === 'top' ? budget.topClip : budget.bottomClip,
                    ),
                )
                .map((row) => row.address);
        return Object.freeze({
            top: Object.freeze(rows('top')),
            bottom: Object.freeze(rows('bottom')),
        });
    }

    setFocusedRegionCell(
        address: PinnedRegionAddress,
        colId: string,
        options: Readonly<FocusOptions> = {},
        source: GridEventSource = 'api',
    ): boolean {
        this.host.assertCanMutate();
        const row = snapshotPinnedRegionAddress(address);
        const normalized = normalizeFocusOptions(options);
        if (
            this.host.getPinnedRegionRank(row) === undefined ||
            !getReachableLeafIds(this.host.columnModel.getLayoutSnapshot()).includes(colId)
        )
            return false;
        return this.commitFocus({ kind: 'region', row, colId }, normalized, source);
    }

    normalizeSpanFocus(
        focus: Readonly<Extract<FocusPosition, { kind: 'cell' }>>,
        projection: Readonly<SpanProjection>,
    ): Readonly<Extract<FocusPosition, { kind: 'cell' }>> {
        const span = projection.getSpanForCell(focus.displayIndex, focus.colId);
        if (
            !span ||
            (span.displayIndex === focus.displayIndex && span.anchor.colId === focus.colId)
        )
            return focus;
        if (span.anchorRow)
            return Object.freeze({ kind: 'cell', ...span.anchorRow, colId: span.anchor.colId });
        if (span.displayIndex === focus.displayIndex)
            return Object.freeze({ ...focus, colId: span.anchor.colId });
        const displayIndex = span.displayIndex;
        const hierarchy = this.host.getHierarchyView();
        const row = hierarchy
            ? this.hierarchyFocusRow(hierarchy, displayIndex)
            : this.host.runValueProcessing(() => {
                  const index = this.host.rowModel.getSourceIndex(displayIndex)!;
                  const data = this.host.rowModel.getSourceRow(index);
                  return {
                      displayIndex,
                      rowId:
                          data === undefined
                              ? null
                              : this.host.getIdentityModel().hasExplicitIdentity()
                                ? (this.host.getIdentityModel().getRowId(index, data) ?? null)
                                : String(index),
                  };
              });
        if (!row) throw new Error('Span anchor row is unavailable');
        return Object.freeze({ kind: 'cell', ...row, colId: span.anchor.colId });
    }
}
