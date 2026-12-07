import {
    prepareClientHierarchy,
    prepareClientHierarchyExpansion,
    prepareClientHierarchyKnownExpansion,
    prepareClientHierarchyPinnedTotals,
    ClientHierarchy,
    type ClientHierarchyInput,
} from '../../data/hierarchy/ClientHierarchy.ts';
import { HierarchyStateModel } from '../../data/hierarchy/HierarchyStateModel.ts';
import type { ClientRowTransactionCandidate } from '../../data/client/ClientRowTransactions';
import type { FocusChange } from '../../model/FocusModel';
import type { HierarchyAddressView } from '../../data/hierarchy/HierarchyView';
import type { HierarchyCounts } from '../../data/hierarchy/HierarchyTypes';
import type { HierarchyProjection } from '../../data/hierarchy/HierarchyIndex';
import type { PaginationState } from '../../types';
import type { PinnedTotalsOptions, PinnedRowRegion } from '../../types/layout';
import type { LegacyGridState } from '../../types';
import type { PreparedAggregates } from '../../data/hierarchy/AggregationService';
import type { RemoteRowModel } from '../../model/RemoteRowModel';
import type { PreparedRemoteConfiguration } from '../../model/RemoteRowModel';
import {
    RemoteHierarchyView,
    type RemoteHierarchyViewOptions,
} from '../../data/hierarchy/RemoteHierarchyView.ts';
import type { ColumnLayoutSnapshot } from '../../model/ColumnLayout.ts';
import type { FocusModel, FocusRowProjection } from '../../model/FocusModel.ts';
import type { RowIdentityModel } from '../../model/RowIdentityModel.ts';
import type { OwnedRowModel } from '../../model/RowModel.ts';
import { isAsyncRowModel } from '../../model/AsyncRowModel.ts';
import {
    SelectionModel,
    type SelectionChange,
    type SelectionHierarchyContext,
} from '../../model/SelectionModel.ts';
import type {
    CellSelectionOptions,
    FocusPosition,
    HierarchyNodeKey,
    RowSelectionOptions,
    SelectionState,
} from '../../types.ts';
import { reconciliationColumns } from '../SelectionReconciliation.ts';
import { isRemoteHierarchyView } from '../../data/hierarchy/RemoteHierarchyKind.ts';

export interface HierarchyFocusInput<T extends object> {
    readonly model: FocusModel;
    readonly focus: Exclude<NonNullable<FocusPosition>, { readonly kind: 'region' }>;
    readonly view: HierarchyAddressView<T>;
    readonly layout: Readonly<ColumnLayoutSnapshot<T>>;
    readonly previousLayout: Readonly<ColumnLayoutSnapshot<T>>;
    readonly previousHierarchy: HierarchyAddressView<T> | null;
    readonly previousRows: OwnedRowModel<T>;
    readonly focusAddress: Readonly<{
        focus: Readonly<FocusPosition>;
        key: Readonly<HierarchyNodeKey>;
    }> | null;
    readonly getAcceptedIdentity: () => RowIdentityModel<T>;
    readonly runValue: <R>(work: () => R) => R;
}

export interface HierarchySelectionInput<T extends object> {
    readonly view: HierarchyAddressView<T>;
    readonly acceptedModel: SelectionModel | null;
    readonly acceptedIdentity: RowIdentityModel<T> | null;
    readonly rowSelection: false | Readonly<RowSelectionOptions>;
    readonly cellSelection: false | Readonly<CellSelectionOptions>;
    readonly restore?: Readonly<SelectionState>;
    readonly canRetain: (identity: RowIdentityModel<T>) => boolean;
    readonly reconcileRanges: (
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
    ) => SelectionState['ranges'];
    readonly prepareRestore: (
        state: Readonly<SelectionState>,
        rows: OwnedRowModel<T>,
        identity: RowIdentityModel<T>,
        model: SelectionModel | null,
    ) => Readonly<SelectionChange> | null;
    readonly runIdentity: <R>(work: () => R) => R;
}

export function createSelectionHierarchyContext<T extends object>(
    view: HierarchyAddressView<T>,
): Readonly<SelectionHierarchyContext> {
    const state = view.getState();
    return Object.freeze({
        schemaKey: JSON.stringify([state.mode, state.columns]),
        keyContext: Object.freeze({
            mode: state.mode,
            columns: state.columns,
            dataEpoch: view.getIdentity().getDataEpoch(),
        }),
        hasNode: (key: Readonly<HierarchyNodeKey>): boolean => view.hasNode(key),
        getDisplayIndex: (key: Readonly<HierarchyNodeKey>): number | undefined =>
            view.getNodeDisplayIndex(key),
    });
}
export function projectHierarchyFocusRow<T extends object>(
    view: HierarchyAddressView<T>,
    index: number,
): Readonly<FocusRowProjection> | null {
    const node = view.getDisplayedRowNode(index);
    if (!node) return null;
    return node.kind === 'leaf' || (node.kind === 'tree' && node.hasData)
        ? { displayIndex: index, rowId: node.rowId }
        : { displayIndex: index, node: { kind: 'node', key: node.key } };
}
export function prepareHierarchyFocusParticipant<T extends object>(
    inputContext: Readonly<HierarchyFocusInput<T>>,
): Readonly<FocusChange> | null {
    const { focus, view, layout } = inputContext;
    if (focus.kind === 'pivotResult') return inputContext.model.prepareFocus(null);
    const columns = reconciliationColumns(layout);
    const context = {
        rowCount: view.getCounts().pageNodes,
        colIds: columns,
        previousColIds: reconciliationColumns(inputContext.previousLayout),
    };
    if (focus.kind === 'header')
        return inputContext.model.prepareReconcile({ ...context, row: null });
    if (focus.kind === 'fullWidth') return inputContext.model.prepareFocus(null);
    if (!context.rowCount || !columns.length) return inputContext.model.prepareFocus(null);
    return inputContext.runValue(() => {
        const input = { identity: view.getIdentity() };
        let key: Readonly<HierarchyNodeKey> | undefined =
            focus.node?.key ??
            (inputContext.focusAddress?.focus === focus
                ? inputContext.focusAddress.key
                : undefined);
        let index: number | undefined;
        if (!focus.node) {
            if (
                !input.identity.isStable() &&
                input.identity.getDataEpoch() !== inputContext.getAcceptedIdentity().getDataEpoch()
            )
                return inputContext.model.prepareFocus(null);
            const sourceIndex =
                typeof focus.rowId === 'string'
                    ? input.identity.getSourceIndexById(focus.rowId)
                    : (view.getSourceIndex(focus.displayIndex) ??
                      inputContext.previousRows.getSourceIndex(focus.displayIndex));
            if (sourceIndex !== undefined) {
                index = view.getSourceDisplayIndex(sourceIndex);
                if (index === undefined) key = view.getSourceNodeKey(sourceIndex);
            } else if (!key && inputContext.previousHierarchy instanceof ClientHierarchy) {
                const previousSource = inputContext.previousHierarchy?.getSourceIndex(
                    focus.displayIndex,
                );
                if (previousSource !== undefined)
                    key = inputContext.previousHierarchy?.getSourceNodeKey(previousSource);
            }
        }
        const state = view.getState();
        let ancestorFallback = false;
        if (
            key &&
            key.mode === state.mode &&
            key.columns.length === state.columns.length &&
            key.columns.every((id, rank) => id === state.columns[rank]) &&
            !(
                key.kind === 'data' &&
                key.dataIdentity.kind === 'source' &&
                key.dataIdentity.dataEpoch !== input.identity.getDataEpoch()
            )
        ) {
            index ??= view.getNodeDisplayIndex(key);
            if (index === undefined) {
                index = view.getNearestVisibleAncestorIndex(key);
                ancestorFallback = index !== undefined;
            }
        }
        let row = projectHierarchyFocusRow(view, index ?? 0);
        if (
            !row &&
            index !== undefined &&
            key?.kind === 'data' &&
            !focus.node &&
            focus.rowId !== null &&
            isRemoteHierarchyView(view) &&
            view.getDisplayRow(index)?.node.kind === 'leaf' &&
            view.getNodeDisplayIndex(key) === index
        )
            // Retained metadata proves the same source node; no unavailable T is fabricated.
            row = { displayIndex: index, rowId: focus.rowId };
        if (row && ancestorFallback)
            return inputContext.model.prepareFocus({
                kind: 'cell',
                ...row,
                colId: view.getAutoColumnId(),
            });
        return row
            ? inputContext.model.prepareReconcile({ ...context, row })
            : inputContext.model.prepareFocus(null);
    });
}
export function prepareHierarchySelectionParticipant<T extends object>(
    inputContext: Readonly<HierarchySelectionInput<T>>,
): { readonly model: SelectionModel | null; readonly change: Readonly<SelectionChange> | null } {
    const { view, restore } = inputContext;

    const input = { identity: view.getIdentity(), rowModel: view.getSourceModel() };
    const context =
        inputContext.rowSelection !== false || inputContext.cellSelection !== false
            ? createSelectionHierarchyContext(view)
            : null;
    const model =
        inputContext.acceptedModel ??
        (context
            ? new SelectionModel(
                  inputContext.rowSelection === false ? false : inputContext.rowSelection.mode,
                  input.identity.getSelectionIdentity(),
                  inputContext.cellSelection,
                  context,
              )
            : null);
    try {
        if (restore !== undefined)
            return {
                model,
                change: inputContext.prepareRestore(restore, input.rowModel, input.identity, model),
            };
        if (!model) return { model, change: null };
        const change = inputContext.runIdentity(() => {
            let entries = model.getRowEntries();
            const replacement =
                inputContext.acceptedModel !== null &&
                input.identity !== inputContext.acceptedIdentity;
            if (replacement || isAsyncRowModel(input.rowModel))
                entries = inputContext.canRetain(input.identity)
                    ? entries.flatMap((entry) => {
                          const sourceIndex = input.identity.getSourceIndexById(entry.rowId);
                          return sourceIndex === undefined || !view.isSourceEligible(sourceIndex)
                              ? []
                              : [{ rowId: entry.rowId, sourceIndex }];
                      })
                    : [];
            if (
                inputContext.rowSelection !== false &&
                !inputContext.rowSelection.retainHiddenSelection
            )
                entries = entries.filter(
                    (entry) => view.getSourceDisplayIndex(entry.sourceIndex) !== undefined,
                );
            let ranges = model.getSnapshot().ranges;
            if (
                replacement ||
                (inputContext.acceptedModel !== null && isAsyncRowModel(input.rowModel))
            ) {
                const retained = new Map(
                    inputContext
                        .reconcileRanges(input.rowModel, input.identity)
                        .map((range) => [range.rangeId, range]),
                );
                ranges = ranges.flatMap((range) =>
                    range.rows.kind === 'hierarchy'
                        ? [range]
                        : retained.has(range.rangeId)
                          ? [retained.get(range.rangeId)!]
                          : [],
                );
            }
            return model.prepareHierarchy(
                context,
                entries,
                input.identity.getSelectionIdentity(),
                ranges,
            );
        });
        return { model, change };
    } catch (error) {
        if (model !== inputContext.acceptedModel) model?.destroy();
        throw error;
    }
}

export interface PreparedHierarchyView<T extends object, V extends HierarchyAddressView<T>> {
    readonly hierarchy: V;
    readonly index: Readonly<HierarchyProjection<T>>;
    readonly counts: Readonly<HierarchyCounts>;
    readonly pagination: Readonly<PaginationState>;
    readonly aggregates?: Readonly<PreparedAggregates>;
}
export interface PreparedGridHierarchy<
    T extends object,
    V extends HierarchyAddressView<T> = ClientHierarchy<T>,
> {
    readonly view: Readonly<PreparedHierarchyView<T, V>>;
    readonly focus?: Readonly<FocusChange> | null;
    assertCanCommit(): void;
    commit(): V;
    dispose(): void;
}

export function prepareRemoteHierarchyExpansion<T extends object>(
    model: RemoteRowModel<T>,
    options: Readonly<RemoteHierarchyViewOptions<T>>,
    handle: number | null,
    expanded: boolean,
): Readonly<PreparedGridHierarchy<T, RemoteHierarchyView<T>>> | null {
    const change = model.prepareHierarchyExpansion(handle, expanded);
    if (!change) return null;
    const hierarchy = model.createHierarchyView({ ...options, change });
    let consumed = false;
    const assertCanCommit = (): void => {
        if (consumed) throw new Error('Remote hierarchy command is stale or consumed');
        change.assertCanCommit();
    };
    return Object.freeze({
        view: Object.freeze({
            hierarchy,
            index: hierarchy.getIndex(),
            counts: hierarchy.getCounts(),
            pagination: hierarchy.getPagination(),
        }),
        assertCanCommit,
        commit: (): RemoteHierarchyView<T> => {
            assertCanCommit();
            consumed = true;
            change.commit();
            return model.createHierarchyView({ ...options });
        },
        dispose: (): void => {
            if (consumed) throw new Error('Remote hierarchy command is consumed');
            consumed = true;
            change.dispose();
        },
    });
}

export function prepareRemoteHierarchyInitialization<T extends object>(
    model: RemoteRowModel<T>,
    options: Readonly<RemoteHierarchyViewOptions<T>>,
    state: Readonly<LegacyGridState>,
): Readonly<PreparedGridHierarchy<T, RemoteHierarchyView<T>>> {
    const change = model.prepareState(state);
    const previousPage = model.getPaginationState();
    const commitRows =
        change.queryChanged ||
        previousPage.enabled !== change.pagination.enabled ||
        previousPage.page !== change.pagination.page ||
        previousPage.pageSize !== change.pagination.pageSize;
    const hierarchy = model.createHierarchyView({ ...options, pagination: change.pagination });
    const version = model.getDataVersion();
    let consumed = false;
    const assertCanCommit = (): void => {
        if (consumed || model.getDataVersion() !== version)
            throw new Error('Initial remote hierarchy command is stale or consumed');
        hierarchy.getCounts();
    };
    return Object.freeze({
        view: Object.freeze({
            hierarchy,
            index: hierarchy.getIndex(),
            counts: hierarchy.getCounts(),
            pagination: hierarchy.getPagination(),
        }),
        assertCanCommit,
        commit: (): RemoteHierarchyView<T> => {
            assertCanCommit();
            consumed = true;
            if (commitRows) change.commit();
            return model.createHierarchyView({ ...options });
        },
        dispose: (): void => {
            if (consumed) throw new Error('Initial remote hierarchy command is consumed');
            consumed = true;
        },
    });
}

/** Same command contract for an unpublished source/query/schema backend. */
export function prepareRemoteHierarchyConfiguration<T extends object>(
    model: RemoteRowModel<T>,
    options: Readonly<RemoteHierarchyViewOptions<T>>,
    configuration: Readonly<PreparedRemoteConfiguration<T>>,
): Readonly<PreparedGridHierarchy<T, RemoteHierarchyView<T>>> {
    const hierarchy = model.createHierarchyView({ ...options, configuration });
    let consumed = false;
    const assertCanCommit = (): void => {
        if (consumed)
            throw new Error('Remote hierarchy configuration command is stale or consumed');
        model.assertCanCommitConfiguration(configuration);
    };
    return Object.freeze({
        view: Object.freeze({
            hierarchy,
            index: hierarchy.getIndex(),
            counts: hierarchy.getCounts(),
            pagination: hierarchy.getPagination(),
        }),
        assertCanCommit,
        commit: (): RemoteHierarchyView<T> => {
            assertCanCommit();
            consumed = true;
            configuration.commit();
            return model.createHierarchyView({ ...options });
        },
        dispose: (): void => {
            if (consumed) throw new Error('Remote hierarchy configuration command is consumed');
            consumed = true;
            configuration.dispose();
        },
    });
}

/** Hierarchy participants only; the existing pipeline owns publication, events and scheduling. */
export function prepareGridHierarchy<T extends object>(
    input: Readonly<ClientHierarchyInput<T>>,
    stateOwner: HierarchyStateModel,
    previous?: ClientHierarchy<T>,
    source?: Readonly<ClientRowTransactionCandidate<T>>,
): Readonly<PreparedGridHierarchy<T>> {
    (source?.identity ?? input.identity).prepareClient();
    const previousState = stateOwner.getSnapshot();
    const previousVersion = stateOwner.getVersion();
    const view = prepareClientHierarchy(input, previous, source);
    try {
        const normalized = view.hierarchy.getState();
        const stateChange =
            normalized === previousState ? null : stateOwner.prepareState(normalized);
        const authored = stateChange?.state ?? previousState;
        if (authored.mode === 'flat')
            throw new Error('Active hierarchy requires its authored state');
        view.bindAuthoredState(authored);
        let consumed = false;
        const assertCanCommit = (): void => {
            if (
                consumed ||
                stateOwner.getVersion() !== previousVersion ||
                stateOwner.getSnapshot() !== previousState
            )
                throw new Error('Prepared hierarchy command state is stale or consumed');
            if (stateChange) stateOwner.assertCanCommit(stateChange);
            view.assertCanCommit();
            const candidate = view.hierarchy.getBuildContext().input;
            if (!candidate.identity.ownsRowModel(candidate.rowModel))
                throw new Error('Prepared hierarchy source identity is stale');
        };
        return Object.freeze({
            view,
            assertCanCommit,
            commit: (): ClientHierarchy<T> => {
                assertCanCommit();
                const hierarchy = view.commit();
                if (stateChange) stateOwner.commitPrepared(stateChange);
                consumed = true;
                return hierarchy;
            },
            dispose: (): void => {
                if (consumed) throw new Error('Cannot dispose a consumed hierarchy command');
                consumed = true;
                view.dispose();
            },
        });
    } catch (error) {
        view.dispose();
        throw error;
    }
}

export function prepareGridHierarchyPinnedTotals<T extends object>(
    previous: ClientHierarchy<T>,
    options: false | Readonly<PinnedTotalsOptions>,
    suppliedCounts: Readonly<Record<PinnedRowRegion, number>>,
): Readonly<PreparedGridHierarchy<T>> {
    const view = prepareClientHierarchyPinnedTotals(previous, options, suppliedCounts);
    return Object.freeze({
        view,
        assertCanCommit: view.assertCanCommit,
        commit: view.commit,
        dispose: view.dispose,
    });
}

export function prepareGridHierarchyExpansion<T extends object>(
    previous: ClientHierarchy<T>,
    stateOwner: HierarchyStateModel,
    handle: number | null,
    expanded: boolean,
): Readonly<PreparedGridHierarchy<T>> | null {
    const view =
        handle === null
            ? prepareClientHierarchyKnownExpansion(previous, stateOwner, expanded)
            : prepareClientHierarchyExpansion(previous, stateOwner, handle, expanded);
    if (!view) return null;
    return Object.freeze({
        view,
        assertCanCommit: view.assertCanCommit,
        commit: view.commit,
        dispose: view.dispose,
    });
}
