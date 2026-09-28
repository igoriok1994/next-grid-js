import type { GridState } from '../types';
import type { ColumnModel } from './ColumnModel';
import { createClientFilterMapping } from './ClientSideFilter.ts';
import { sortClientMapping } from './ClientSideSort.ts';
import type { ClientSideRowModel } from './RowModel';
import type { ValueService } from './ValueService';

type ClientDataState = Pick<GridState, 'filters' | 'quickFilter' | 'sort'>;

export function createClientDataMapping<T extends Record<string, unknown>>(
    rowModel: ClientSideRowModel<T>,
    columnModel: ColumnModel<T>,
    valueService: ValueService<T>,
    state: Readonly<ClientDataState>,
): Uint32Array | null {
    let mapping = createClientFilterMapping(
        rowModel,
        columnModel,
        valueService,
        state.filters,
        state.quickFilter,
    );
    if (state.sort.length === 0) return mapping;

    if (mapping === null) {
        mapping = createIdentityMapping(rowModel.getSourceRowCount());
    }
    return sortClientMapping(
        mapping,
        rowModel,
        columnModel,
        valueService,
        state.sort,
    );
}

function createIdentityMapping(rowCount: number): Uint32Array {
    const mapping = new Uint32Array(rowCount);
    for (let sourceIndex = 0; sourceIndex < rowCount; sourceIndex++) {
        mapping[sourceIndex] = sourceIndex;
    }
    return mapping;
}
