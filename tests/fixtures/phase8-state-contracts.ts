import type { GridState, GridStatePatch, GridStateV4, SelectionStateV3 } from '../../src/types';
import type { GridStateV4Patch, SuspendedGridViewState } from '../../src/index';

export function stateContracts(
    state: GridState,
    legacy: GridStateV4,
    result: SelectionStateV3,
): void {
    const oldPatch: GridStateV4Patch = legacy;
    const patch: GridStatePatch = { version: 5, selection: result };
    const suspended: SuspendedGridViewState | null = state.suspended;
    void oldPatch;
    void patch;
    void suspended;
    const suspendedSource: SuspendedGridViewState = {
        columns: state.columns,
        selection: legacy.selection,
        sort: state.sort,
        focus: { kind: 'cell', row: { rowId: 'source-row' }, colId: 'id' },
    };
    const suspendedHeader: SuspendedGridViewState = {
        ...suspendedSource,
        focus: { kind: 'header', colId: 'id' },
    };
    const suspendedEpoch: SuspendedGridViewState = {
        ...suspendedSource,
        focus: {
            kind: 'cell',
            row: { kind: 'source', sourceIndex: 0, dataEpoch: 'epoch' },
            colId: 'id',
        },
    };
    void suspendedHeader;
    void suspendedEpoch;
    const invalidSuspended: SuspendedGridViewState = {
        ...suspendedSource,
        // @ts-expect-error Suspended source focus requires persistent membership, not display ranks.
        focus: { kind: 'cell', row: { displayIndex: 0 }, colId: 'id' },
    };
    void invalidSuspended;
    // @ts-expect-error State snapshots are readonly.
    state.version = 5;
    const positional: GridStatePatch = {
        version: 5,
        // @ts-expect-error Detail addresses cannot be display ranks.
        details: { version: 1, expanded: [{ displayIndex: 0 }] },
    };
    const focus: GridStatePatch = {
        version: 5,
        // @ts-expect-error Full-width state focus requires persistent real membership.
        focus: { kind: 'fullWidth', row: { displayIndex: 0 }, preferredColId: null },
    };
    const limit: GridStatePatch = {
        version: 5,
        // @ts-expect-error Runtime limits cannot be supplied through serialized pivot state.
        pivot: { enabled: false, maxGeneratedColumns: 100 },
    };
    // @ts-expect-error Pinned application data is not serialized state.
    const pinned: GridStatePatch = { version: 5, pinnedRows: [{ id: 'a', data: {} }] };
    void positional;
    void focus;
    void limit;
    void pinned;
}
