import type { PivotDormantColumnState, PivotState } from '../types';
import type { GridPivotCommands } from './commands/GridPivotCommands';

// What the core answers about pivot when the pivot module is not installed: pivot stays
// disabled, so there is no view, no suspended source and no dormant column.

const DISABLED: Readonly<PivotState> = Object.freeze({ enabled: false });
const NO_DORMANT_COLUMNS: readonly Readonly<PivotDormantColumnState>[] = Object.freeze([]);

export type CorePivotCommands<T extends object> = Pick<
    GridPivotCommands<T>,
    'getView' | 'getState' | 'getSuspended' | 'getDormantColumns' | 'replaceSuspended' | 'destroy'
>;

export const NO_PIVOT = Object.freeze({
    getView: (): null => null,
    getState: (): Readonly<PivotState> => DISABLED,
    getSuspended: (): null => null,
    getDormantColumns: (): readonly Readonly<PivotDormantColumnState>[] => NO_DORMANT_COLUMNS,
    replaceSuspended: (): void => {},
    destroy: (): void => {},
} satisfies CorePivotCommands<object>);

export function missingPivotModule(): Error {
    return new Error('Pivot requires PivotModule');
}
