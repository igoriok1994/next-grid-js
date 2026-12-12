import type { RowGeometryCommands } from './RowGeometryCommands';
import type { GridGroupingFeature } from '../modules/GridFeatures';
import type { CommandTransactions } from './CommandTransactions';
import type { PinnedRowCommands } from './PinnedRowCommands';
import type { CellSpanCommands } from './CellSpanCommands';
import type {
    GridCommandPipeline,
    AdvancedFocusPosition,
    GridCommandPipelineHooks,
    HierarchySourceCommit,
} from '../GridCommandPipeline';
import { paginationStatesEqual } from './GridCommandSupport.ts';
import { SelectionCommands } from './SelectionCommands.ts';
import type { ColumnLayoutSnapshot } from '../../model/ColumnLayout.ts';
import { ClientSideRowModel } from '../../model/RowModel.ts';
import type { PreparedRemoteConfiguration } from '../../model/RemoteRowModel';
import { RowIdentityModel } from '../../model/RowIdentityModel.ts';
import { type FocusChange } from '../../model/FocusModel.ts';
import { SelectionModel } from '../../model/SelectionModel.ts';
import type {
    GridEventSource,
    GridState,
    LegacyGridState,
    ColumnState,
    SelectionState,
} from '../../types.ts';
import { type GridStateChange } from '../GridStateModel.ts';
import { UndoRedoModel } from '../../model/UndoRedoModel.ts';
import { prepareRowHistory } from '../../data/client/RowHistory.ts';
import type { HistoryOptions, HistoryChangedEvent } from '../../types.ts';
import {
    HierarchyStateModel,
    hierarchyStatesEqual,
} from '../../data/hierarchy/HierarchyStateModel.ts';
import { type ClientHierarchy } from '../../data/hierarchy/ClientHierarchy.ts';
import { isClientHierarchy } from '../../data/hierarchy/ClientHierarchyKind.ts';
import type { HierarchyAddressView } from '../../data/hierarchy/HierarchyView';
import type { RemoteHierarchyView } from '../../data/hierarchy/RemoteHierarchyView';
import { hierarchyFullWidthKinds } from '../GridHierarchyHeightController.ts';
import {
    FLAT_HIERARCHY_STATE,
    normalizeHierarchyOptions,
    hierarchyRuntimesEqual,
    type NormalizedHierarchyOptions,
} from '../../data/hierarchy/HierarchyNormalization.ts';
import {
    prepareRemoteHierarchyExpansion,
    prepareRemoteHierarchyInitialization,
    prepareRemoteHierarchyConfiguration,
    type PreparedGridHierarchy,
} from './GridHierarchyCommands.ts';
import type {
    HierarchyCounts,
    HierarchyState,
    HierarchyOptions,
    RowGroupingOptions,
    DisplayNode,
    DisplayNodeAddress,
    HierarchyNodeKey,
} from '../../types';
import type { PreparedPresentation } from '../GridCommandContext';
import { isRemoteRowModel } from '../../model/AsyncRowModel.ts';
import { isRemoteHierarchyView } from '../../data/hierarchy/RemoteHierarchyKind.ts';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by HierarchyCommands; the pipeline remains their owner. */
export interface HierarchyCommandsHost<T extends object> {
    /** The grouping module, or `missingGroupingModule` without it. */
    requireGrouping(): GridGroupingFeature;
    readonly acceptSpanChange: CellSpanCommands<T>['acceptSpanChange'];
    readonly applyStatePatch: Pipeline<T>['applyStatePatch'];
    readonly assertCanMutate: Pipeline<T>['assertCanMutate'];
    cellAnchor: Pipeline<T>['cellAnchor'];
    readonly columnCommands: Pipeline<T>['columnCommands'];
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly commitIdentity: Pipeline<T>['commitIdentity'];
    emptySelection: Pipeline<T>['emptySelection'];
    readonly finishMutation: CommandTransactions<T>['finishMutation'];
    readonly focusModel: Pipeline<T>['focusModel'];
    readonly getFocusPosition: Pipeline<T>['getFocusPosition'];
    readonly getIdentityModel: Pipeline<T>['getIdentityModel'];
    readonly getPivotRequestState: Pipeline<T>['getPivotRequestState'];
    readonly getPivotView: Pipeline<T>['getPivotView'];
    readonly getState: Pipeline<T>['getState'];
    hierarchy: Pipeline<T>['hierarchy'];
    hierarchyAdapters: Pipeline<T>['hierarchyAdapters'];
    hierarchyRuntime: Pipeline<T>['hierarchyRuntime'];
    hierarchyState: Pipeline<T>['hierarchyState'];
    historyModel: Pipeline<T>['historyModel'];
    readonly historyOptions: Pipeline<T>['historyOptions'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly identityConfig: Pipeline<T>['identityConfig'];
    readonly identityModel: Pipeline<T>['identityModel'];
    readonly initialColumns: Pipeline<T>['initialColumns'];
    initialDetails: Pipeline<T>['initialDetails'];
    initialSelection: Pipeline<T>['initialSelection'];
    readonly navigationCommands: Pipeline<T>['navigationCommands'];
    readonly pendingPins: Pipeline<T>['pendingPins'];
    readonly pinnedHierarchyOptions: PinnedRowCommands<T>['pinnedHierarchyOptions'];
    readonly pivotCommands: Pipeline<T>['pivotCommands'];
    readonly pivotViewCommands: NonNullable<Pipeline<T>['pivotViewCommands']>;
    readonly prepareIdentity: Pipeline<T>['prepareIdentity'];
    readonly preparePresentation: CommandTransactions<T>['preparePresentation'];
    processingVersion: Pipeline<T>['processingVersion'];
    publishedRemoteHierarchyState: Pipeline<T>['publishedRemoteHierarchyState'];
    readonly replaceRowModel: Pipeline<T>['replaceRowModel'];
    readonly resolveHeightSourceAddress: RowGeometryCommands<T>['resolveHeightSourceAddress'];
    readonly rowHeights: Pipeline<T>['rowHeights'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly runDatasourceCallback: Pipeline<T>['runDatasourceCallback'];
    readonly runDomFocus: Pipeline<T>['runDomFocus'];
    readonly runValueProcessing: Pipeline<T>['runValueProcessing'];
    savedEmptySelection: Pipeline<T>['savedEmptySelection'];
    readonly selectionCommands: Pipeline<T>['selectionCommands'];
    selectionModel: Pipeline<T>['selectionModel'];
    readonly serverPivotCommands: NonNullable<Pipeline<T>['serverPivotCommands']>;
    readonly setFocusedDisplayCell: Pipeline<T>['setFocusedDisplayCell'];
    readonly setFocusedPivotCell: Pipeline<T>['setFocusedPivotCell'];
    readonly setPivotGroupExpanded: Pipeline<T>['setPivotGroupExpanded'];
    readonly stateModel: Pipeline<T>['stateModel'];
    readonly transactionVersion: Pipeline<T>['transactionVersion'];
    treeInventory: Pipeline<T>['treeInventory'];
    readonly valueService: Pipeline<T>['valueService'];
    readonly withIdentityErrors: Pipeline<T>['withIdentityErrors'];
}

/** Client and remote hierarchy installation, grouping, expansion and committed hierarchy views. Prepared participants are shared with the GridHierarchyCommands helpers. */
export class HierarchyCommands<T extends object> {
    private readonly host: HierarchyCommandsHost<T>;
    private remoteReadView: RemoteHierarchyView<T> | null = null;
    private remoteReadIdentity: RowIdentityModel<T> | null = null;

    constructor(host: HierarchyCommandsHost<T>) {
        this.host = host;
    }

    initializeHierarchy(
        identity: RowIdentityModel<T>,
        state: Readonly<LegacyGridState>,
    ): Readonly<GridState> {
        const runtime = this.host.hierarchyRuntime!;
        const authored = this.host.hierarchyState!.getSnapshot();
        if (authored.mode === 'flat') throw new Error('Invalid initial client hierarchy');
        // Shape/width validation precedes callbacks; final pin geometry uses the future display count.
        this.host.columnModel.prepareHierarchyColumn(
            runtime.autoColumn,
            { ...this.host.columnModel.getLayoutSnapshot().context, isMeasurable: false },
            this.host.initialColumns,
        );
        const command = this.host.runValueProcessing(() =>
            isRemoteRowModel(this.host.rowModel)
                ? prepareRemoteHierarchyInitialization(
                      this.host.rowModel,
                      {
                          model: this.host.rowModel,
                          identity,
                          autoColumnId: runtime.autoColumn.colId,
                          labels: runtime.labels,
                          aggregateFormatter: runtime.aggregateFormatter,
                          ...this.host.pinnedHierarchyOptions(),
                          runCallback: <R>(work: () => R): R =>
                              this.host.runDatasourceCallback(work),
                      },
                      state,
                  )
                : this.host.requireGrouping().prepareGridHierarchy(
                      {
                          rowModel: this.host.rowModel as ClientSideRowModel<T>,
                          identity,
                          columnModel: this.host.columnModel,
                          valueService: this.host.valueService,
                          runtime,
                          state: authored,
                          processing: state,
                          tree: this.host.treeInventory,
                          rowHeights: this.host.rowHeights,
                          ...this.host.pinnedHierarchyOptions(),
                      },
                      this.host.hierarchyState!,
                  ),
        );
        let interaction:
            | ReturnType<NonNullable<GridCommandPipelineHooks<T>['prepareHierarchyInteraction']>>
            | undefined;
        let settled = false;
        let initial: ReturnType<SelectionCommands<T>['prepareHierarchySelection']> | undefined;
        try {
            const view = command.view;
            const change = paginationStatesEqual(state.pagination, view.pagination)
                ? null
                : this.host.stateModel.preparePatch({ version: 1, pagination: view.pagination });
            const columns = this.host.columnModel.prepareHierarchyColumn(
                runtime.autoColumn,
                this.host.runValueProcessing(() =>
                    this.host.columnCommands.captureColumnContext(view.counts.pageNodes),
                ),
                this.host.initialColumns,
            );
            const presentation = this.host.preparePresentation(
                change?.state ?? state,
                columns,
                view.counts.pageNodes,
                view.counts.visibleNodes,
                this.host.rowModel,
                view.counts.eligibleRows,
                view.counts.sourceRows,
                undefined,
                undefined,
                isClientHierarchy(view.hierarchy) || isRemoteHierarchyView(view.hierarchy)
                    ? view.hierarchy
                    : undefined,
            );
            initial = this.host.selectionCommands.prepareHierarchySelection(
                view.hierarchy,
                presentation.layout,
                'stateRestore',
                this.host.initialSelection,
            );
            interaction = this.host.hooks.prepareHierarchyInteraction
                ? this.host.runValueProcessing(() =>
                      this.host.hooks.prepareHierarchyInteraction!(
                          view.hierarchy,
                          presentation.layout,
                      ),
                  )
                : undefined;
            if (interaction?.assertCanCommit)
                this.host.runValueProcessing(interaction.assertCanCommit);
            command.assertCanCommit();
            if (columns) this.host.columnModel.assertCanCommit(columns);
            if (change) this.host.stateModel.assertCanCommit(change);
            if (initial.change) initial.model!.assertCanCommit(initial.change);
            presentation.pinnedRows?.assertCanCommit();
            this.host.hierarchy = this.host.runValueProcessing(() => command.commit());
            this.acceptRemoteHierarchyOwner();
            settled = true;
            if (change) this.host.stateModel.commitPrepared(change);
            if (columns) this.host.columnModel.commitPrepared(columns);
            this.host.processingVersion++;
            this.host.selectionModel = initial.model;
            this.host.commitIdentity(identity);
            if (initial.change) initial.model!.commitPrepared(initial.change);
            this.host.selectionCommands.retainSelectedIdentities();
            interaction?.commit();
            this.host.acceptSpanChange(presentation.spans);
            presentation.pinnedRows?.accept();
            presentation.commit?.();
            this.host.initialSelection = undefined;
            this.host.initialDetails = undefined;
            return this.host.getState();
        } catch (error) {
            if (!settled) {
                settled = true;
                this.discardHierarchyCommand(
                    command,
                    interaction,
                    [error],
                    initial?.model ?? undefined,
                );
            }
            throw error;
        } finally {
            if (!settled)
                this.discardHierarchyCommand(command, interaction, [], initial?.model ?? undefined);
        }
    }

    hierarchyContentPresentation(
        view: HierarchyAddressView<T>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
    ): Readonly<PreparedPresentation<T>> | undefined {
        if (
            !this.host.hooks.getFullWidthAddress ||
            (!isClientHierarchy(view) && !isRemoteHierarchyView(view))
        )
            return undefined;
        const counts = view.getCounts();
        return {
            state: this.host.stateModel.getCommittedState(),
            layout,
            rowCount: counts.pageNodes,
            totalRowCount: counts.visibleNodes,
            sourceRowCount: counts.sourceRows,
            heightHierarchy: view,
            fullWidth: hierarchyFullWidthKinds(view),
            getHeightRow: (
                rank,
            ): Readonly<import('../../types/layout').DataRowHeightParams<T>> | undefined => {
                const node = view.getDisplayedRowNode(rank);
                if (node?.kind !== 'leaf' && !(node?.kind === 'tree' && node.hasData))
                    return undefined;
                return {
                    kind: 'data',
                    data: node.data,
                    sourceIndex: node.sourceIndex,
                    dataVersion: view.getSourceModel().getDataVersion(),
                };
            },
        };
    }

    getHierarchyCellValue(displayIndex: number, colId: string, raw: boolean): unknown {
        const hierarchy = this.getHierarchyView();
        if (!hierarchy) throw new Error('Hierarchy display value requires hierarchy');
        return hierarchy.getHierarchyCellValue(displayIndex, colId, raw);
    }

    getHierarchyCounts(): Readonly<HierarchyCounts> | null {
        return this.getHierarchyView()?.getCounts() ?? null;
    }

    getClientHierarchy(): ClientHierarchy<T> | null {
        if (this.host.getPivotView()) return null;
        return isClientHierarchy(this.host.hierarchy) ? this.host.hierarchy : null;
    }

    prepareHierarchyHeightReset(
        addresses?: readonly import('../../types/layout').RowHeightAddress[],
    ): {
        view: ClientHierarchy<T> | RemoteHierarchyView<T>;
        handles?: ReadonlySet<number> | true;
        sourceIndices?: ReadonlySet<number>;
        filteredFullWidthSourceIndices?: ReadonlySet<number>;
        commit: () => void;
        dispose: () => void;
    } | null {
        const current = isClientHierarchy(this.host.hierarchy)
            ? this.host.hierarchy
            : this.getHierarchyView();
        if (!isClientHierarchy(current) && !isRemoteHierarchyView(current)) return null;
        const handles =
            addresses === undefined
                ? undefined
                : new Set(
                      addresses.map((address) => {
                          const key =
                              'kind' in address && address.kind === 'node'
                                  ? address.key
                                  : ((): Readonly<HierarchyNodeKey> | undefined => {
                                        const source =
                                            this.host.resolveHeightSourceAddress(address);
                                        return source === undefined
                                            ? undefined
                                            : current.getSourceNodeKey(source);
                                    })();
                          const handle =
                              key === undefined ? undefined : current.getHeightHandle(key);
                          if (handle === undefined) throw new Error('Unknown row for height reset');
                          return handle;
                      }),
                  );
        const sourceIndices =
            handles && (this.host.hooks.getFullWidthAddress || this.host.hooks.detailEnabled)
                ? new Set(
                      [...handles].flatMap((handle) => {
                          const source = current.getHeightSourceIndex(handle);
                          return source === undefined ? [] : [source];
                      }),
                  )
                : undefined;
        if (isRemoteHierarchyView(current))
            return {
                view: current,
                handles: handles ?? true,
                sourceIndices,
                commit: (): void => {},
                dispose: (): void => {},
            };
        return this.host.runValueProcessing(() => {
            const change = this.host
                .requireGrouping()
                .prepareClientHierarchyHeightReset(current, handles, this.host.rowHeights);
            const version = this.host.transactionVersion;
            return {
                view: change.hierarchy,
                sourceIndices,
                filteredFullWidthSourceIndices: change.filteredFullWidthSourceIndices,
                commit: (): void => {
                    if (this.host.hierarchy !== current || version !== this.host.transactionVersion)
                        throw new Error('Stale height reset');
                    change.assertCanCommit();
                    this.host.hierarchy = change.commit();
                },
                dispose: change.dispose,
            };
        });
    }

    getHierarchyView(): HierarchyAddressView<T> | null {
        if (this.host.getPivotView()) return null;
        const current = this.host.hierarchy;
        if (!isRemoteHierarchyView(current) || current.isCurrent()) return current;
        if (this.remoteReadView?.isCurrent()) return this.remoteReadView;
        const model = this.host.rowModel;
        const runtime = this.host.hierarchyRuntime;
        if (!isRemoteRowModel(model) || !runtime || !model.getHierarchyStore())
            throw new Error('Remote hierarchy read projection requires its active source');
        const acceptedIdentity = this.host.getIdentityModel();
        let identity = this.remoteReadIdentity;
        if (!identity?.isSourceCurrent()) {
            this.clearRemoteReadView();
            identity = acceptedIdentity.isSourceCurrent()
                ? acceptedIdentity
                : this.host.prepareIdentity(model);
            // Read candidates target an already accepted source, unlike staged query owners.
            identity.acceptSourceRevision();
        }
        this.remoteReadIdentity = identity;
        return (this.remoteReadView = model.createHierarchyView({
            identity,
            autoColumnId: runtime.autoColumn.colId,
            labels: runtime.labels,
            aggregateFormatter: runtime.aggregateFormatter,
            ...this.host.pinnedHierarchyOptions(),
            runCallback: <R>(work: () => R): R => this.host.runDatasourceCallback(work),
        }));
    }

    clearRemoteReadView(): void {
        if (this.remoteReadIdentity && this.remoteReadIdentity !== this.host.identityModel)
            this.remoteReadIdentity.destroy();
        this.remoteReadView = null;
        this.remoteReadIdentity = null;
    }

    acceptRemoteHierarchyOwner(): void {
        if (isRemoteRowModel(this.host.rowModel) && this.host.rowModel.getHierarchyStore()) {
            this.host.hierarchyState = this.host.rowModel.getHierarchyStore()!.getStateOwner();
            this.host.publishedRemoteHierarchyState = this.host.hierarchyState.getSnapshot();
        } else this.host.publishedRemoteHierarchyState = null;
    }

    setHierarchyMetadataLimit(limit: number): boolean {
        this.host.assertCanMutate();
        if (!Number.isSafeInteger(limit) || limit < 1)
            throw new RangeError('Hierarchy metadata limit must be a positive safe integer');
        if (isRemoteRowModel(this.host.rowModel) && this.host.rowModel.getHierarchyStore())
            return this.host.runValueProcessing(
                () =>
                    isRemoteRowModel(this.host.rowModel) &&
                    this.host.rowModel.setHierarchyMetadataLimit(limit),
            );
        throw new Error('Hierarchy metadata limits apply only to server-side hierarchy');
    }

    getGroupingState(): Readonly<HierarchyState> {
        return (
            this.host.publishedRemoteHierarchyState ??
            this.host.hierarchyState?.getSnapshot() ??
            FLAT_HIERARCHY_STATE
        );
    }

    private prepareExpansionCommand(
        handle: number | null,
        expanded: boolean,
    ): Readonly<PreparedGridHierarchy<T, HierarchyAddressView<T>>> | null {
        if (isClientHierarchy(this.host.hierarchy))
            return this.host
                .requireGrouping()
                .prepareGridHierarchyExpansion(
                    this.host.hierarchy,
                    this.host.hierarchyState!,
                    handle,
                    expanded,
                );
        const rows = this.host.rowModel;
        if (!isRemoteRowModel(rows) || !this.host.hierarchyRuntime)
            throw new Error('Expansion requires an indexed row strategy');
        return prepareRemoteHierarchyExpansion(
            rows,
            {
                model: rows,
                identity: this.getHierarchyView()!.getIdentity(),
                autoColumnId: this.host.hierarchyRuntime.autoColumn.colId,
                labels: this.host.hierarchyRuntime.labels,
                aggregateFormatter: this.host.hierarchyRuntime.aggregateFormatter,
                ...this.host.pinnedHierarchyOptions(),
                runCallback: <R>(work: () => R): R => this.host.runDatasourceCallback(work),
            },
            handle,
            expanded,
        );
    }

    getDisplayedRowNode(index: number): Readonly<DisplayNode<T>> | undefined {
        if (this.host.pivotCommands.getView()) return undefined;
        return this.getHierarchyView()?.getDisplayedRowNode(index);
    }

    handleHierarchyKey(key: string): boolean {
        this.host.assertCanMutate();
        const hierarchy = this.getHierarchyView();
        const focus = this.host.getFocusPosition();
        const pivot = this.host.getPivotView();
        if (pivot && focus?.kind === 'pivotResult') {
            if (
                this.host.columnModel.getVisualColumnById(focus.cell.column.colId)?.kind !==
                'pivotGroup'
            )
                return false;
            const node = pivot.getNode(focus.cell.row);
            if (!node) return false;
            const rtl = this.host.columnModel.getLayoutSnapshot().context.direction === 'rtl';
            const forward = key === (rtl ? 'ArrowLeft' : 'ArrowRight'),
                backward = key === (rtl ? 'ArrowRight' : 'ArrowLeft'),
                toggle = key === 'Enter' || key === ' ';
            if (
                (node.childCount.count > 0 || node.childCount.kind === 'estimated') &&
                (toggle || (forward && !node.expanded) || (backward && node.expanded))
            ) {
                this.host.setPivotGroupExpanded(
                    node.address,
                    toggle ? !node.expanded : forward,
                    'ui',
                );
                return true;
            }
            const index = pivot.getDisplayIndex(node.address);
            const target =
                forward && node.expanded && index !== undefined
                    ? pivot.getDisplayedRowNode(index + 1)?.address
                    : backward
                      ? node.parent
                      : undefined;
            if (target) {
                this.host.setFocusedPivotCell(
                    { ...focus.cell, row: target },
                    { focusDom: false },
                    'ui',
                );
                return true;
            }
            return false;
        }
        if (!hierarchy || focus?.kind !== 'cell' || focus.colId !== hierarchy.getAutoColumnId())
            return false;
        const node = hierarchy.getDisplayedRowNode(focus.displayIndex);
        if (!node || node.kind === 'aggregate') return false;
        const branch = node.kind === 'group' || node.kind === 'tree';
        const hasChildren = branch && node.childCount.count > 0;
        const rtl = this.host.columnModel.getLayoutSnapshot().context.direction === 'rtl';
        const forward = key === (rtl ? 'ArrowLeft' : 'ArrowRight');
        const backward = key === (rtl ? 'ArrowRight' : 'ArrowLeft');
        const toggle = key === 'Enter' || key === ' ';
        if (hasChildren && (toggle || (forward && !node.expanded) || (backward && node.expanded))) {
            this.setGroupExpanded(
                { kind: 'node', key: node.key },
                toggle ? !node.expanded : forward,
                'ui',
            );
            return true;
        }
        if (forward && hasChildren && node.expanded) {
            const child = hierarchy.getDisplayedRowNode(focus.displayIndex + 1);
            if (
                child?.parent &&
                hierarchy.getNodeDisplayIndex(child.parent.key) === focus.displayIndex
            )
                this.host.setFocusedDisplayCell(
                    { row: { kind: 'node', key: child.key }, colId: focus.colId },
                    { focusDom: false },
                    'ui',
                );
            return true;
        }
        if (backward && node.parent && hierarchy.getNodeDisplayIndex(node.parent.key) !== undefined)
            return this.host.setFocusedDisplayCell(
                { row: node.parent, colId: focus.colId },
                { focusDom: false },
                'ui',
            );
        return false;
    }

    setRowGrouping(options: Readonly<RowGroupingOptions<T>> | false): void {
        if (this.host.getPivotView())
            throw new Error('Source grouping cannot change while pivot is active');
        this.host.assertCanMutate();
        if (options === false) {
            if (this.host.hierarchy?.getState().mode === 'group') this.setHierarchyOptions(false);
            return;
        }
        if (this.host.hierarchy?.getState().mode === 'tree')
            throw new Error(
                'setRowGrouping cannot replace active tree mode; use setHierarchyOptions',
            );
        const runtime = this.host.hierarchyRuntime;
        const state = this.host.hierarchyState?.getSnapshot();
        const common = state && state.mode !== 'flat' ? state : runtime?.state;
        this.setHierarchyOptions({
            rowGrouping: options,
            valueColumns: common?.valueColumns,
            aggregationScope: common?.aggregationScope,
            groupTotals: common?.groupTotals,
            grandTotal: common?.grandTotal,
            defaultExpandedDepth: common?.expansion.defaultExpandedDepth,
            aggregateFunctions: runtime?.aggregateFunctions,
            aggregateFormatter: runtime?.aggregateFormatter,
        });
    }

    setHierarchyOptions(options: Readonly<HierarchyOptions<T>> | false): void {
        if (this.host.getPivotView())
            throw new Error('Source hierarchy cannot change while pivot is active');
        this.host.assertCanMutate();
        if (this.host.getPivotRequestState().status !== 'idle')
            this.host.serverPivotCommands.cancelServerPivot();
        if (options === false) {
            if (this.host.hierarchy)
                this.host.applyStatePatch({ version: 4, hierarchy: FLAT_HIERARCHY_STATE }, 'api');
            return;
        }
        const remote =
            isRemoteRowModel(this.host.rowModel) && this.host.rowModel.kind === 'serverSide';
        if (!(this.host.rowModel instanceof ClientSideRowModel) && !remote)
            throw new Error('Hierarchy requires owned client or serverSide rows');
        const runtime = normalizeHierarchyOptions(
            options,
            this.host.columnModel,
            remote ? 'serverSide' : 'client',
            this.host.identityConfig,
        );
        if (runtime.mode === 'flat') throw new Error('Expected active hierarchy configuration');
        const owner = this.host.hierarchyState ?? new HierarchyStateModel(FLAT_HIERARCHY_STATE);
        const previous = owner.getSnapshot();
        const sameSchema =
            previous.mode === runtime.mode &&
            previous.columns.length === runtime.state.columns.length &&
            previous.columns.every((id, index) => id === runtime.state.columns[index]);
        const state = sameSchema
            ? Object.freeze({
                  ...runtime.state,
                  expansion: Object.freeze({
                      ...runtime.state.expansion,
                      overrides: previous.expansion.overrides,
                  }),
              })
            : runtime.state;
        const authored = owner.prepareState(state)?.state ?? previous;
        if (authored.mode === 'flat') throw new Error('Expected active hierarchy state');
        if (
            this.host.hierarchy &&
            authored === previous &&
            this.host.hierarchyRuntime &&
            hierarchyRuntimesEqual(this.host.hierarchyRuntime, runtime)
        )
            return;
        this.installHierarchyRuntime(runtime, authored, owner);
    }

    installHierarchyRuntime(
        runtime: Readonly<Exclude<NormalizedHierarchyOptions<T>, { mode: 'flat' }>>,
        state: Readonly<Exclude<HierarchyState, { mode: 'flat' }>>,
        owner: HierarchyStateModel,
        source: GridEventSource = 'api',
        processing: GridStateChange | null = null,
        restoreColumns?: Readonly<ColumnState>,
        selectionRestore?: Readonly<SelectionState>,
        focusRestore?: Readonly<AdvancedFocusPosition> | null,
        detailRestore?: Readonly<import('../../types').DetailState>,
    ): void {
        const previous = this.host.rowModel;
        if (isRemoteRowModel(previous) && previous.kind === 'serverSide') {
            this.installRemoteHierarchyRuntime(
                runtime,
                state,
                owner,
                source,
                processing,
                restoreColumns,
                selectionRestore,
                undefined,
                focusRestore,
                detailRestore,
            );
            return;
        }
        if (!(previous instanceof ClientSideRowModel))
            throw new Error('Hierarchy requires owned client rows');
        this.host.requireGrouping();
        let model = previous;
        let identity = this.host.getIdentityModel();
        let tree = this.host.treeInventory;
        let resetHistory = false;
        try {
            const columns = this.host.columnModel.prepareHierarchyColumn(
                runtime.autoColumn,
                { ...this.host.columnModel.getLayoutSnapshot().context, isMeasurable: false },
                restoreColumns,
            );
            const columnState =
                restoreColumns === undefined
                    ? undefined
                    : (columns?.state ?? this.host.columnModel.getColumnState());
            if (runtime.mode === 'tree') {
                const adapter = runtime.treeData;
                // DF-006 tracks atomic kind migration; configuration cannot re-ingest stale children.
                if (tree && (tree.inputKind === 'path') !== (adapter.getDataPath !== undefined))
                    throw new Error(
                        'Changing tree input kind requires disabling hierarchy, explicit setRowData(newInput), then installing the new adapter',
                    );
                if (tree) {
                    const old = tree.options.treeData;
                    if (
                        old.getDataPath !== adapter.getDataPath ||
                        old.getChildren !== adapter.getChildren ||
                        old.getTreeKey !== adapter.getTreeKey
                    ) {
                        resetHistory = true;
                        tree = this.host.runValueProcessing(() =>
                            this.host.requireGrouping().prepareTreeRefresh(
                                Object.freeze({
                                    ...tree!,
                                    options: Object.freeze({ ...tree!.options, treeData: adapter }),
                                }),
                                model,
                            ),
                        );
                    }
                } else {
                    resetHistory = true;
                    const prepared = this.host.runValueProcessing(() =>
                        this.host
                            .requireGrouping()
                            .prepareTreeInput(
                                Object.freeze(
                                    Array.from(
                                        { length: previous.getSourceRowCount() },
                                        (_, index) => previous.getSourceRow(index)!,
                                    ),
                                ),
                                { treeData: adapter, identity: this.host.identityConfig },
                            ),
                    );
                    const sameRows =
                        prepared.sourceRows.length === previous.getSourceRowCount() &&
                        prepared.sourceRows.every(
                            (row, index) => row === previous.getSourceRow(index),
                        );
                    if (!sameRows) {
                        model = new ClientSideRowModel(
                            prepared.sourceRows,
                            undefined,
                            previous.getDataVersion() + 1,
                        );
                        identity = this.host.prepareIdentity(model);
                    }
                    tree = Object.freeze({ ...prepared, rowModel: model });
                }
            }
            const command = this.host.runValueProcessing(() =>
                this.host.requireGrouping().prepareGridHierarchy(
                    {
                        rowModel: model,
                        identity,
                        columnModel: this.host.columnModel,
                        valueService: this.host.valueService,
                        runtime,
                        state,
                        processing: processing?.state ?? this.host.stateModel.getCommittedState(),
                        tree: runtime.mode === 'tree' ? tree : undefined,
                        rowHeights: this.host.rowHeights,
                        ...this.host.pinnedHierarchyOptions(),
                    },
                    owner,
                    this.getClientHierarchy() ?? undefined,
                ),
            );
            this.commitHierarchyView(
                command,
                source,
                processing,
                columnState,
                model !== previous
                    ? {
                          previous,
                          candidate: { rowModel: model, identity },
                          previousEpoch: this.host.getIdentityModel().getDataEpoch(),
                          nextTree: tree,
                      }
                    : undefined,
                runtime,
                owner,
                tree,
                resetHistory,
                selectionRestore,
                undefined,
                focusRestore,
                detailRestore,
            );
        } catch (error) {
            if (identity !== this.host.identityModel) identity.destroy();
            if (owner !== this.host.hierarchyState) owner.destroy();
            throw error;
        }
    }

    installRemoteHierarchyRuntime(
        runtime: Readonly<Exclude<NormalizedHierarchyOptions<T>, { mode: 'flat' }>>,
        state: Readonly<Exclude<HierarchyState, { mode: 'flat' }>>,
        owner: HierarchyStateModel,
        source: GridEventSource,
        processing: GridStateChange | null,
        restoreColumns?: Readonly<ColumnState>,
        selectionRestore?: Readonly<SelectionState>,
        preparedConfiguration?: Readonly<PreparedRemoteConfiguration<T>>,
        focusRestore?: Readonly<AdvancedFocusPosition> | null,
        detailRestore?: Readonly<import('../../types').DetailState>,
    ): void {
        const model = this.host.rowModel;
        if (!isRemoteRowModel(model) || model.kind !== 'serverSide' || runtime.mode !== 'group')
            throw new Error('Remote hierarchy requires serverSide grouping');
        const requested = processing?.state ?? this.host.stateModel.getCommittedState();
        const configuration =
            preparedConfiguration ??
            model.prepareHierarchyConfiguration(
                {
                    rowGroupCols: state.columns,
                    aggregateNames: new Set(Object.keys(runtime.aggregateFunctions)),
                    expansion: state.expansion,
                },
                {
                    valueCols: state.valueColumns,
                    aggregationScope: state.aggregationScope,
                    groupTotals: state.groupTotals,
                    grandTotal: state.grandTotal,
                },
                requested,
            );
        let identity = this.host.getIdentityModel();
        let command: Readonly<PreparedGridHierarchy<T, RemoteHierarchyView<T>>> | undefined;
        try {
            this.host.columnModel.prepareHierarchyColumn(
                runtime.autoColumn,
                { ...this.host.columnModel.getLayoutSnapshot().context, isMeasurable: false },
                restoreColumns,
            );
            if (configuration?.queryChanged) identity = this.host.prepareIdentity(model);
            if (
                configuration?.queryChanged &&
                selectionRestore &&
                (selectionRestore.rowIds.length || selectionRestore.ranges.length)
            )
                throw new Error('Cannot restore unloaded selection while changing a remote query');
            const options = {
                model,
                identity,
                autoColumnId: runtime.autoColumn.colId,
                labels: runtime.labels,
                aggregateFormatter: runtime.aggregateFormatter,
                ...this.host.pinnedHierarchyOptions(),
                runCallback: <R>(work: () => R): R => this.host.runDatasourceCallback(work),
            };
            command = configuration
                ? prepareRemoteHierarchyConfiguration(model, options, configuration)
                : prepareRemoteHierarchyInitialization(model, options, requested);
            this.commitHierarchyView(
                command,
                source,
                processing,
                restoreColumns,
                undefined,
                runtime,
                owner,
                undefined,
                false,
                selectionRestore,
                identity,
                focusRestore,
                detailRestore,
            );
        } catch (error) {
            if (!command) configuration?.dispose();
            if (identity !== this.host.identityModel) identity.destroy();
            throw error;
        }
    }

    rememberHierarchyRuntime(
        runtime: Readonly<Exclude<NormalizedHierarchyOptions<T>, { mode: 'flat' }>>,
    ): void {
        // Dormant adapters must not retain old expansion snapshots or replaced aggregate callbacks.
        const adapter = Object.freeze({
            ...runtime,
            aggregateFunctions: Object.freeze({}),
            aggregateFormatter: undefined,
            state: Object.freeze({
                ...runtime.state,
                expansion: Object.freeze({
                    defaultExpandedDepth: runtime.state.expansion.defaultExpandedDepth,
                    overrides: Object.freeze([]),
                }),
            }),
        });
        this.host.hierarchyAdapters =
            adapter.mode === 'group'
                ? Object.freeze({ ...this.host.hierarchyAdapters, group: adapter })
                : Object.freeze({ ...this.host.hierarchyAdapters, tree: adapter });
    }

    setGroupExpanded(
        address: Readonly<DisplayNodeAddress>,
        expanded: boolean,
        source: GridEventSource = 'api',
    ): boolean {
        this.host.assertCanMutate();
        if (!this.host.hierarchy || !this.host.hierarchyState)
            throw new Error('Expansion requires active hierarchy');
        if (address?.kind !== 'node' || address.key.kind !== 'branch')
            throw new Error('Expansion requires a branch address');
        const handle = this.getHierarchyView()!.getBranchHandle({ ...address.key, kind: 'branch' });
        if (handle === undefined) throw new Error('Unknown hierarchy branch');
        const command = this.host.runValueProcessing(() =>
            this.prepareExpansionCommand(handle, expanded),
        );
        return command ? this.commitHierarchyView(command, source) : false;
    }

    toggleHierarchyFromUi(address: Readonly<DisplayNodeAddress>): boolean {
        this.host.assertCanMutate();
        const hierarchy = this.getHierarchyView();
        if (
            !hierarchy ||
            !this.host.hierarchyState ||
            address?.kind !== 'node' ||
            address.key.kind !== 'branch'
        )
            return false;
        const handle = hierarchy.getBranchHandle({ ...address.key, kind: 'branch' });
        if (handle === undefined || hierarchy.getNodeDisplayIndex(address.key) === undefined)
            return false;
        const command = this.host.runValueProcessing(() =>
            this.prepareExpansionCommand(handle, !hierarchy.getIndex().isExpanded(handle)),
        );
        if (!command) return false;
        let focus: Readonly<FocusChange> | null;
        try {
            const index = command.view.hierarchy.getNodeDisplayIndex(address.key);
            const row = this.host.navigationCommands.hierarchyFocusRow(
                command.view.hierarchy,
                index ?? 0,
            );
            focus = this.host.focusModel.prepareFocus(
                row
                    ? { kind: 'cell', ...row, colId: this.host.hierarchyRuntime!.autoColumn.colId }
                    : null,
            );
        } catch (error) {
            this.discardHierarchyCommand(command, undefined, [error]);
            throw error;
        }
        const accepted = this.commitHierarchyView(Object.freeze({ ...command, focus }), 'ui');
        if (accepted && this.host.hooks.focusDom) this.host.runDomFocus(this.host.hooks.focusDom);
        return accepted;
    }

    expandAllGroups(source: GridEventSource = 'api'): boolean {
        return this.setKnownExpansion(true, source);
    }

    collapseAllGroups(source: GridEventSource = 'api'): boolean {
        return this.setKnownExpansion(false, source);
    }

    private setKnownExpansion(expanded: boolean, source: GridEventSource): boolean {
        const pivot = this.host.getPivotView();
        if (pivot?.isRemote()) {
            this.host.assertCanMutate();
            if (this.host.getPivotRequestState().status !== 'idle')
                this.host.serverPivotCommands.cancelServerPivot();
        }
        if (pivot)
            return this.host.pivotViewCommands.commitPivotCommand(
                pivot.kernel.config,
                source,
                undefined,
                undefined,
                undefined,
                { defaultExpandedDepth: expanded ? 'all' : 0, overrides: [] },
            );
        this.host.assertCanMutate();
        if (!this.host.hierarchy || !this.host.hierarchyState)
            throw new Error('Expansion requires active hierarchy');
        const command = this.host.runValueProcessing(() =>
            this.prepareExpansionCommand(null, expanded),
        );
        return command ? this.commitHierarchyView(command, source) : false;
    }

    commitHierarchyView(
        command: Readonly<PreparedGridHierarchy<T, HierarchyAddressView<T>>>,
        source: GridEventSource,
        requestedChange: GridStateChange | null = null,
        restoreColumns?: Readonly<ColumnState>,
        mutation?: Readonly<HierarchySourceCommit<T>>,
        runtime: NonNullable<Pipeline<T>['hierarchyRuntime']> = this.host.hierarchyRuntime!,
        owner = this.host.hierarchyState!,
        nextTree = this.host.treeInventory,
        resetHistory = false,
        selectionRestore?: Readonly<SelectionState>,
        nextIdentity?: RowIdentityModel<T>,
        focusRestore?: Readonly<AdvancedFocusPosition> | null,
        detailRestore?: Readonly<import('../../types').DetailState>,
    ): boolean {
        const previousState = this.host.getState();
        const view = command.view;
        const current = this.getHierarchyView();
        const projectedIdentity =
            nextIdentity ??
            (isRemoteHierarchyView(view.hierarchy) ? view.hierarchy.getIdentity() : undefined);
        let interaction:
            | ReturnType<NonNullable<GridCommandPipelineHooks<T>['prepareHierarchyInteraction']>>
            | undefined;
        let settled = false;
        try {
            const requested = requestedChange?.state ?? this.host.stateModel.getCommittedState();
            const change = paginationStatesEqual(requested.pagination, view.pagination)
                ? requestedChange
                : this.host.stateModel.preparePatch({ ...requested, pagination: view.pagination });
            const columns = this.host.columnModel.prepareHierarchyColumn(
                runtime.autoColumn,
                this.host.runValueProcessing(() =>
                    this.host.columnCommands.captureColumnContext(view.counts.pageNodes),
                ),
                restoreColumns,
            );
            const modelChanged =
                current === null ||
                (projectedIdentity !== undefined &&
                    projectedIdentity !== this.host.identityModel) ||
                !hierarchyRuntimesEqual(this.host.hierarchyRuntime!, runtime) ||
                view.index !== current.getIndex() ||
                view.aggregates !==
                    (isClientHierarchy(current) ? current.getAggregates() : undefined) ||
                !paginationStatesEqual(current.getPagination(), view.pagination);
            const authoredChanged = !hierarchyStatesEqual(
                view.hierarchy.getState(),
                previousState.hierarchy,
            );
            if (
                !change &&
                !columns &&
                !modelChanged &&
                !authoredChanged &&
                selectionRestore === undefined &&
                focusRestore === undefined &&
                detailRestore === undefined &&
                this.host.pendingPins === undefined
            )
                return false;
            const state = change?.state ?? requested;
            let presentation = this.host.preparePresentation(
                state,
                columns,
                view.counts.pageNodes,
                view.counts.visibleNodes,
                mutation?.candidate.rowModel ?? this.host.rowModel,
                view.counts.eligibleRows,
                view.counts.sourceRows,
                undefined,
                undefined,
                isClientHierarchy(view.hierarchy) || isRemoteHierarchyView(view.hierarchy)
                    ? view.hierarchy
                    : undefined,
                undefined,
                this.host.hooks.detailEnabled
                    ? { identity: projectedIdentity, details: detailRestore }
                    : undefined,
            );
            interaction = this.host.hooks.prepareHierarchyInteraction
                ? this.host.runValueProcessing(() =>
                      this.host.hooks.prepareHierarchyInteraction!(
                          view.hierarchy,
                          presentation.layout,
                      ),
                  )
                : undefined;
            const previousClient =
                mutation?.previous instanceof ClientSideRowModel ? mutation.previous : undefined;
            const commitRenderer =
                mutation && previousClient && this.host.hooks.prepareRowTransaction
                    ? this.host.runValueProcessing(() =>
                          this.host.hooks.prepareRowTransaction!(
                              previousClient,
                              mutation.candidate.rowModel,
                          ),
                      )
                    : undefined;
            const focus = focusRestore
                ? this.host.navigationCommands.prepareContentFocus(
                      focusRestore,
                      presentation,
                      view.hierarchy.getSourceModel(),
                      view.hierarchy.getIdentity(),
                      undefined,
                      undefined,
                      true,
                  )
                : focusRestore === null &&
                    (this.host.getFocusPosition()?.kind === 'fullWidth' ||
                        this.host.getFocusPosition()?.kind === 'region')
                  ? this.host.focusModel.prepareFocus(null)
                  : command.focus === undefined
                    ? this.host.navigationCommands.prepareHierarchyFocusReconcile(
                          view.hierarchy,
                          presentation.layout,
                          presentation,
                      )
                    : command.focus;
            const selection = this.host.selectionCommands.prepareHierarchySelection(
                view.hierarchy,
                presentation.layout,
                source,
                selectionRestore,
                presentation,
            );
            if (
                !change &&
                !columns &&
                !modelChanged &&
                !authoredChanged &&
                !focus &&
                !presentation.preparedDetail &&
                this.host.pendingPins === undefined &&
                (!selection.change ||
                    selection.change.selection === selection.change.previousSelection)
            )
                return false;
            const history =
                mutation?.transaction && this.host.historyOptions !== false && !mutation.replay
                    ? this.host.withIdentityErrors(source, () =>
                          prepareRowHistory(
                              mutation.transaction!,
                              mutation.previousEpoch,
                              this.host.historyOptions as Readonly<Required<HistoryOptions>>,
                              mutation.cellChanges?.changes,
                              mutation.tree,
                          ),
                      )
                    : null;
            if (interaction?.assertCanCommit)
                this.host.runValueProcessing(interaction.assertCanCommit);
            command.assertCanCommit();
            if (columns) this.host.columnModel.assertCanCommit(columns);
            if (change) this.host.stateModel.assertCanCommit(change);
            if (focus) this.host.focusModel.assertCanCommit(focus);
            if (selection.change) selection.model!.assertCanCommit(selection.change);
            const nextMode = view.hierarchy.getState().mode;
            this.host.hierarchy = this.host.runValueProcessing(() => command.commit());
            this.host.hierarchyState = owner;
            this.host.hierarchyRuntime = runtime;
            this.rememberHierarchyRuntime(runtime);
            this.host.treeInventory = nextTree;
            if (previousState.hierarchy.mode !== nextMode) {
                this.host.emptySelection = null;
                this.host.savedEmptySelection = null;
            }
            settled = true;
            if (isClientHierarchy(current)) current.destroy();
            if (mutation) {
                this.host.replaceRowModel(mutation.candidate.rowModel);
                this.host.commitIdentity(mutation.candidate.identity);
                this.host.treeInventory = mutation.nextTree ?? mutation.tree?.inventory;
                this.host.cellAnchor = null;
            }
            if (projectedIdentity && projectedIdentity !== this.host.identityModel) {
                this.host.commitIdentity(projectedIdentity);
                this.host.cellAnchor = null;
            }
            this.acceptRemoteHierarchyOwner();
            this.clearRemoteReadView();
            if (change) this.host.stateModel.commitPrepared(change);
            if (columns) this.host.columnModel.commitPrepared(columns);
            this.host.selectionModel = selection.model;
            if (selection.change) selection.model!.commitPrepared(selection.change);
            this.host.selectionCommands.retainSelectedIdentities();
            if (modelChanged) this.host.processingVersion++;
            this.host.navigationCommands.commitReconciledFocus(focus);
            let historyReason: HistoryChangedEvent['reason'] | undefined;
            if (resetHistory && this.host.historyModel?.clear()) {
                historyReason = 'dataChange';
            } else if (mutation?.replay) {
                this.host.historyModel!.accept(mutation.replay);
                historyReason = mutation.replay.direction;
            } else if (mutation && history) {
                this.host.historyModel ??= new UndoRedoModel(
                    this.host.historyOptions as Readonly<Required<HistoryOptions>>,
                );
                this.host.historyModel.push(history, history);
                historyReason = 'record';
            } else if (mutation && this.host.historyModel?.clear())
                historyReason =
                    mutation.transaction &&
                    mutation.candidate.identity.getDataEpoch() === mutation.previousEpoch
                        ? 'limit'
                        : 'dataChange';
            if (interaction || commitRenderer) {
                const prepared = presentation;
                const acceptInteraction = interaction?.commit;
                presentation = {
                    ...prepared,
                    commit: (): void => {
                        acceptInteraction?.();
                        commitRenderer?.();
                        if (prepared.commit) prepared.commit();
                        else this.host.hooks.updatePresentation(this.host.getState());
                    },
                };
            }
            this.host.finishMutation({
                source,
                state,
                change,
                resetScrollTop:
                    !!change &&
                    (change.sortChanged || change.filterChanged || change.paginationChanged),
                columns: columns?.state !== previousState.columns ? columns : null,
                previousState,
                rowMutation: modelChanged || presentation.preparedDetail != null,
                presentation,
                selection: selection.change,
                focus,
                rowTransaction: mutation?.report,
                cellChanges: mutation?.cellChanges,
                historyReason,
            });
            return true;
        } catch (error) {
            if (!settled) {
                settled = true;
                this.discardHierarchyCommand(command, interaction, [error]);
            }
            throw error;
        } finally {
            if (!settled) this.discardHierarchyCommand(command, interaction);
        }
    }

    discardHierarchyCommand(
        command: Readonly<PreparedGridHierarchy<T, HierarchyAddressView<T>>> | null,
        interaction:
            | ReturnType<NonNullable<GridCommandPipelineHooks<T>['prepareHierarchyInteraction']>>
            | undefined,
        causes: readonly unknown[] = [],
        selection?: SelectionModel,
    ): void {
        const errors = [...causes];
        try {
            if (interaction?.dispose) this.host.runValueProcessing(() => interaction.dispose!());
        } catch (error) {
            errors.push(error);
        }
        try {
            selection?.destroy();
        } catch (error) {
            errors.push(error);
        }
        try {
            command?.dispose();
        } catch (error) {
            errors.push(error);
        }
        if (errors.length === 1) throw errors[0];
        if (errors.length > 1)
            throw new AggregateError(errors, 'Hierarchy preparation and cleanup failed');
    }
}
