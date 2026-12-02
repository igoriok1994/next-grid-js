import { Grid } from '../../../src/grid/FullGrid';
import type { FocusPosition, GridState, SelectionState } from '../../../src';

/** Source-only regression fixtures fail explicitly if they accidentally enter pivot. */
export class SourceFixtureGrid<T extends object> extends Grid<T> {
    override getSelectionState(): Readonly<SelectionState> {
        const state = super.getSelectionState();
        if (state.version === 3) throw new Error('This fixture requires source selection');
        return state;
    }
    override getState(): Readonly<GridState> & { readonly selection: Readonly<SelectionState> } {
        return sourceFixtureState(super.getState());
    }
    override getFocusPosition(): Readonly<Exclude<FocusPosition, { kind: 'pivotResult' }>> {
        const focus = super.getFocusPosition();
        if (focus?.kind === 'pivotResult') throw new Error('This fixture requires source focus');
        return focus;
    }
}

export function sourceFixtureState(
    state: Readonly<GridState>,
): Readonly<GridState> & { readonly selection: Readonly<SelectionState> } {
    const selection = state.selection;
    if (selection.version === 3) throw new Error('This fixture requires source state');
    return Object.freeze({ ...state, selection });
}
