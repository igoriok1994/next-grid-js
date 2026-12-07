import type { PivotDormantColumnState, PivotState } from '../types';

// What the core answers about pivot when the pivot module is not installed: pivot stays
// disabled, so there is no view, no suspended source and no dormant column.

const DISABLED: Readonly<PivotState> = Object.freeze({ enabled: false });
const NO_DORMANT_COLUMNS: readonly Readonly<PivotDormantColumnState>[] = Object.freeze([]);

export const NO_PIVOT = Object.freeze({
    getView: (): null => null,
    getState: (): Readonly<PivotState> => DISABLED,
    getSuspended: (): null => null,
    getDormantColumns: (): readonly Readonly<PivotDormantColumnState>[] => NO_DORMANT_COLUMNS,
    destroy: (): void => {},
});

export function missingPivotModule(): Error {
    return new Error('Pivot requires PivotModule');
}
