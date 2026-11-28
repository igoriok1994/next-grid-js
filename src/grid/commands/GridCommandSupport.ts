import { type ClientRowTransactionCandidate } from '../../data/client/ClientRowTransactions.ts';
import type { RowTransactionResult, GridState, FocusOptions, RowAddress } from '../../types.ts';
import type { RowSelectionSummary } from '../GridCommandPipeline';

export function assertRowAddress(address: Readonly<RowAddress>): void {
    if (address === null || typeof address !== 'object' || Array.isArray(address))
        throw new Error('Row address requires a display index or identity');
    const keys = Object.keys(address);
    if (keys.length !== 1 || (keys[0] !== 'displayIndex' && keys[0] !== 'rowId'))
        throw new Error('Row address requires exactly one display index or identity');
    if (keys[0] === 'rowId') {
        if (typeof address.rowId !== 'string' || address.rowId.length === 0)
            throw new Error('Row address identity must be nonempty');
    } else if (
        address.displayIndex === undefined ||
        !Number.isSafeInteger(address.displayIndex) ||
        address.displayIndex < 0
    )
        throw new Error('Row address requires a non-negative safe display index');
}

export function normalizeFocusOptions(value: Readonly<FocusOptions>): Required<FocusOptions> {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        throw new Error('Focus options must be an object');
    for (const key of Object.keys(value)) {
        if (key !== 'focusDom' && key !== 'ensureVisible')
            throw new Error(`Unknown focus option "${key}"`);
        const option = value[key];
        if (option !== undefined && typeof option !== 'boolean')
            throw new Error(`Focus option "${key}" must be boolean`);
    }
    return { focusDom: value.focusDom ?? true, ensureVisible: value.ensureVisible ?? true };
}

export const DISABLED_ROW_SELECTION: Readonly<RowSelectionSummary> = Object.freeze({
    disabled: true,
    checked: false,
    mixed: false,
});

export function describeRowTransaction<T extends object>(
    candidate: Readonly<ClientRowTransactionCandidate<T>>,
    previousDataEpoch: string,
): Readonly<RowTransactionResult> {
    return Object.freeze({
        status: candidate.kind === 'changed' ? 'applied' : 'unchanged',
        previousDataEpoch,
        dataEpoch: candidate.identity.getDataEpoch(),
        added: Object.freeze(
            candidate.added.map((item) =>
                Object.freeze({
                    rowId: candidate.identity.getRowId(item.sourceIndex)!,
                    sourceIndex: item.sourceIndex,
                }),
            ),
        ),
        updated: Object.freeze(
            candidate.updated.map((item) =>
                Object.freeze({
                    previousRowId: item.rowId,
                    rowId: candidate.identity.getRowId(item.sourceIndex)!,
                    previousSourceIndex: item.previousSourceIndex,
                    sourceIndex: item.sourceIndex,
                }),
            ),
        ),
        removed: Object.freeze(
            candidate.removed.map((item) =>
                Object.freeze({
                    rowId: item.rowId,
                    sourceIndex: item.sourceIndex,
                }),
            ),
        ),
    });
}

export function paginationStatesEqual(
    left: Readonly<GridState['pagination']>,
    right: Readonly<GridState['pagination']>,
): boolean {
    return (
        left.enabled === right.enabled &&
        left.page === right.page &&
        left.pageSize === right.pageSize
    );
}

export const EMPTY_PIN_PROJECTION = Object.freeze({
    top: Object.freeze([]),
    bottom: Object.freeze([]),
    excludedRanks: Object.freeze([]),
});
