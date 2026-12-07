import {
    prepareClientHierarchy,
    prepareClientHierarchyExpansion,
    prepareClientHierarchyKnownExpansion,
    prepareClientHierarchyPinnedTotals,
    type ClientHierarchy,
    type ClientHierarchyInput,
} from '../../data/hierarchy/ClientHierarchy.ts';
import type { HierarchyStateModel } from '../../data/hierarchy/HierarchyStateModel';
import type { ClientRowTransactionCandidate } from '../../data/client/ClientRowTransactions';
import type { PinnedTotalsOptions, PinnedRowRegion } from '../../types/layout';
import type { PreparedGridHierarchy } from './GridHierarchyCommands';

// Client grouping and tree commands; the grouping module hands them to the core.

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
