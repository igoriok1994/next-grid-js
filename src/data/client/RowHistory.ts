import type { CellValueChangeRecord, HistoryOptions, RowDataUpdate } from '../../types.ts';
import type { ClientRowTransactionCandidate } from './ClientRowTransactions.ts';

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
}

/** Only changed row references survive; no full source/model/identity is retained. */
export function prepareRowHistory<T extends object>(
    candidate: Readonly<ClientRowTransactionCandidate<T>>,
    previousEpoch: string,
    limits: Readonly<Required<HistoryOptions>>,
    cellChanges?: readonly Readonly<CellValueChangeRecord>[],
): Readonly<RowHistoryEntry<T>> | null {
    const rows = candidate.updated.length * 2 + candidate.added.length + candidate.removed.length;
    const cells = cellChanges?.length ?? 0;
    if (
        candidate.kind === 'unchanged' ||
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
