import type { CellValueChangeRecord, HistoryOptions, RowDataUpdate } from '../../types.ts';
import type { ClientRowTransactionCandidate } from './ClientRowTransactions.ts';
import type { PreparedTreeTransaction, TreeEdgeChange } from '../hierarchy/TreeIngestion';

interface Insert<T extends object> {
    readonly data: T;
    readonly sourceIndex: number;
}
export interface RowHistoryDelta<T extends object> {
    readonly remove: readonly string[];
    readonly update: readonly Readonly<RowDataUpdate<T>>[];
    readonly insert: readonly Readonly<Insert<T>>[];
}
export interface RowHistoryEntry<T extends object> {
    readonly dataEpoch: string;
    readonly forward: Readonly<RowHistoryDelta<T>>;
    readonly inverse: Readonly<RowHistoryDelta<T>>;
    readonly rows: number;
    readonly cells: number;
    readonly cellChanges?: readonly Readonly<CellValueChangeRecord>[];
    readonly hierarchy?: Readonly<{
        inputKind: 'path' | 'nested';
        forwardEdges: readonly Readonly<TreeEdgeChange<T>>[];
        inverseEdges: readonly Readonly<TreeEdgeChange<T>>[];
    }>;
}

/** Only changed row references survive; no full source/model/identity is retained. */
export function prepareRowHistory<T extends object>(
    candidate: Readonly<ClientRowTransactionCandidate<T>>,
    previousEpoch: string,
    limits: Readonly<Required<HistoryOptions>>,
    cellChanges?: readonly Readonly<CellValueChangeRecord>[],
    tree?: Readonly<PreparedTreeTransaction<T>>,
): Readonly<RowHistoryEntry<T>> | null {
    if (tree && tree.source !== candidate)
        throw new Error('History tree and source candidates must match');
    let rows = candidate.updated.length * 2 + candidate.added.length + candidate.removed.length;
    if (tree) {
        rows += tree.forwardEdges.length + tree.inverseEdges.length;
        const collections = new Set<readonly T[]>();
        for (const edges of [tree.forwardEdges, tree.inverseEdges])
            for (const edge of edges) {
                if (rows > limits.maxRows) return null;
                const state = edge.state;
                if (
                    state?.ingestedChildren !== undefined &&
                    !collections.has(state.ingestedChildren)
                ) {
                    collections.add(state.ingestedChildren);
                    rows += state.ingestedDescendantCount;
                }
            }
    }
    const cells = cellChanges?.length ?? 0;
    if (
        (candidate.kind === 'unchanged' && !tree?.forwardEdges.length) ||
        candidate.identity.getDataEpoch() !== previousEpoch ||
        rows > limits.maxRows ||
        cells > limits.maxCells
    )
        return null;
    const insertions = (items: readonly Readonly<Insert<T>>[]): readonly Readonly<Insert<T>>[] =>
        Object.freeze(
            items
                .map(({ data, sourceIndex }) => Object.freeze({ data, sourceIndex }))
                .sort((a, b) => a.sourceIndex - b.sourceIndex),
        );
    return Object.freeze({
        dataEpoch: previousEpoch,
        rows,
        cells,
        cellChanges,
        ...(tree
            ? {
                  hierarchy: Object.freeze({
                      inputKind: tree.inventory.inputKind,
                      forwardEdges: tree.forwardEdges,
                      inverseEdges: tree.inverseEdges,
                  }),
              }
            : {}),
        forward: Object.freeze({
            remove: Object.freeze(candidate.removed.map((item) => item.rowId)),
            update: Object.freeze(
                candidate.updated.map(({ rowId, data }) => Object.freeze({ rowId, data })),
            ),
            insert: insertions(candidate.added),
        }),
        inverse: Object.freeze({
            remove: Object.freeze(
                candidate.added.map(
                    (item) => candidate.identity.getRowId(item.sourceIndex, item.data)!,
                ),
            ),
            update: Object.freeze(
                candidate.updated.map((item) =>
                    Object.freeze({
                        rowId: candidate.identity.getRowId(item.sourceIndex, item.data)!,
                        data: item.previousData,
                    }),
                ),
            ),
            insert: insertions(candidate.removed),
        }),
    });
}
