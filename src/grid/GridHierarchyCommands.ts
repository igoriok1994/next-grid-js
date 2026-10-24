import {
    prepareClientHierarchy,
    prepareClientHierarchyExpansion,
    prepareClientHierarchyKnownExpansion,
    type ClientHierarchy,
    type ClientHierarchyInput,
} from '../data/hierarchy/ClientHierarchy.ts';
import { HierarchyStateModel } from '../data/hierarchy/HierarchyStateModel.ts';
import type { ClientRowTransactionCandidate } from '../data/client/ClientRowTransactions';
import type { FocusChange } from '../model/FocusModel';
import type { HierarchyAddressView } from '../data/hierarchy/HierarchyView';
import type { HierarchyCounts } from '../data/hierarchy/HierarchyTypes';
import type { HierarchyProjection } from '../data/hierarchy/HierarchyIndex';
import type { PaginationState } from '../types';
import type { LegacyGridState } from '../types';
import type { PreparedAggregates } from '../data/hierarchy/AggregationService';
import type { RemoteRowModel } from '../model/RemoteRowModel';
import type { PreparedRemoteConfiguration } from '../model/RemoteRowModel';
import {
    RemoteHierarchyView,
    type RemoteHierarchyViewOptions,
} from '../data/hierarchy/RemoteHierarchyView.ts';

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
    const hierarchy = new RemoteHierarchyView({ ...options, model, change });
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
            return new RemoteHierarchyView({ ...options, model });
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
    const hierarchy = new RemoteHierarchyView({ ...options, model, pagination: change.pagination });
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
            return new RemoteHierarchyView({ ...options, model });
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
    const hierarchy = new RemoteHierarchyView({ ...options, model, configuration });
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
            return new RemoteHierarchyView({ ...options, model });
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
