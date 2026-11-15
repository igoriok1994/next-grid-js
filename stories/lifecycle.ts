import { Grid } from '../src';
import type { GridOptions, SelectionState, SelectionStateV3 } from '../src';

export function sourceStorySelection(
    state: Readonly<SelectionState | SelectionStateV3>,
): Readonly<SelectionState> {
    if (state.version === 3) throw new Error('This story requires source row selection');
    return state;
}

const owners = new Map<string, Array<() => void>>();
let activeOwner: Array<() => void> | null = null;

export function registerStoryCleanup(cleanup: () => void): void {
    if (!activeOwner) throw new Error('Story cleanup requires the preview lifecycle decorator');
    activeOwner.push(cleanup);
}

function destroyOwner(cleanups: Array<() => void>): void {
    for (const destroy of cleanups.splice(0)) destroy();
}

export function prepareStoryGrids(id: string): () => void {
    const previous = owners.get(id);
    if (previous) destroyOwner(previous);
    const cleanups: Array<() => void> = [];
    owners.set(id, cleanups);
    // A delayed teardown must only destroy its own render generation.
    return (): void => {
        destroyOwner(cleanups);
        if (owners.get(id) === cleanups) owners.delete(id);
    };
}

export function renderStoryGrids<T>(id: string, render: () => T): T {
    const previousOwner = activeOwner;
    const cleanups = owners.get(id) ?? [];
    destroyOwner(cleanups);
    owners.set(id, cleanups);
    activeOwner = cleanups;
    try {
        return render();
    } catch (error) {
        destroyOwner(cleanups);
        throw error;
    } finally {
        activeOwner = previousOwner;
    }
}

export function createStoryGrid<T extends object>(options: GridOptions<T>): Grid<T> {
    if (!activeOwner) throw new Error('Story grid requires the preview lifecycle decorator');
    const grid = new Grid<T>(options);
    activeOwner.push(() => grid.destroy());
    return grid;
}
