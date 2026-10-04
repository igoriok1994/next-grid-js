import type { GridState, PaginationState } from '../../types';
import type { ColumnModel } from '../../model/ColumnModel';
import { createClientFilterMapping } from './ClientSideFilter.ts';
import { createPaginationProjection } from './ClientSidePagination.ts';
import { sortClientMapping } from './ClientSideSort.ts';
import type { ClientDisplayView, ClientSideRowModel } from '../../model/RowModel';
import type { ValueService } from '../../model/ValueService';
import {
    isKernelEligible,
    prepareClientData,
} from './ClientProcessingPreparation.ts';
import { processClientData } from './ClientProcessingKernel.ts';

type ClientDataState = Pick<
    GridState,
    'filters' | 'quickFilter' | 'sort' | 'pagination'
>;

export interface ClientDataResult {
    readonly view: Readonly<ClientDisplayView>;
    readonly pagination: Readonly<PaginationState>;
    readonly processingPath: 'identity' | 'kernel' | 'fallback';
}

export function createClientDataView<T extends object>(
    rowModel: ClientSideRowModel<T>,
    columnModel: ColumnModel<T>,
    valueService: ValueService<T>,
    state: Readonly<ClientDataState>,
): Readonly<ClientDataResult> {
    const hasOperations =
        Object.keys(state.filters).length > 0 ||
        state.quickFilter.length > 0 ||
        state.sort.length > 0;
    let processingPath: ClientDataResult['processingPath'] = 'identity';
    let mapping: Uint32Array | null = null;
    if (hasOperations && isKernelEligible(columnModel, state)) {
        const prepared = prepareClientData(rowModel, columnModel, valueService, state);
        mapping = processClientData(prepared, state);
        processingPath = 'kernel';
    } else if (hasOperations) {
        mapping = createBaseMapping(rowModel, columnModel, valueService, state);
        processingPath = 'fallback';
    }
    const totalRowCount = mapping?.length ?? rowModel.getSourceRowCount();
    const projection = createPaginationProjection(totalRowCount, state.pagination);
    const view: Readonly<ClientDisplayView> = Object.freeze({
        mapping,
        totalRowCount,
        windowStart: projection.windowStart,
        windowLength: projection.windowLength,
    });

    return Object.freeze({
        view,
        pagination: projection.pagination,
        processingPath,
    });
}

function createBaseMapping<T extends object>(
    rowModel: ClientSideRowModel<T>,
    columnModel: ColumnModel<T>,
    valueService: ValueService<T>,
    state: Readonly<Pick<ClientDataState, 'filters' | 'quickFilter' | 'sort'>>,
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
